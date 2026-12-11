import { EntityManager } from '@mikro-orm/sqlite';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Dirent, promises as fs } from 'fs';
import { randomUUID } from 'node:crypto';
import * as path from 'path';
import { MediaType, Target, Title } from '../common/common.dto.js';
import { Transaction, transactional } from '../common/transaction.utils.js';
import {
  titleNamesOfMovie,
  titleNamesOfSeries,
} from '../common/title.utils.js';
import { DOWNLOADS_DIR } from '../consts.js';
import { EventsService } from '../events/events.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { MetadataService } from '../metadata/metadata.service.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  byName,
  entryExists,
  isDirectory,
  measureDisk,
  readDirectory,
  STAT_BATCH_SIZE,
} from './disk.utils.js';
import {
  CleanupSchedule,
  LibraryEntryDto,
  LibraryFolderDto,
  LibrarySettingsDto,
} from './library.dto.js';
import {
  describeError,
  folderMatchesTitle,
  isInsideFolder,
  libraryFolderPaths,
  TitleMatch,
  parseMediaFolderName,
  relativePath,
} from './library.utils.js';
import { INDEXED_FIELDS, MediaFile } from './media-file.entity.js';

// SQLite limits the number of values in one statement
const INDEX_BATCH_SIZE = 500;

/** The key of the library settings in the settings store */
const LIBRARY_SETTINGS_KEY = 'library';

const DEFAULT_LIBRARY_SETTINGS: LibrarySettingsDto = {
  movieFolders: {},
  seriesFolders: {},
  cleanup: CleanupSchedule.Daily,
  maxDiskUsagePercent: null,
};

/** A file on disk with the title it belongs to, as a scan found it */
export type IndexableFile = Pick<
  MediaFile,
  | 'path'
  | 'tmdbId'
  | 'season'
  | 'episode'
  | 'lastEpisode'
  | 'size'
  | 'modifiedAt'
>;

/** A file that an import put into the library */
export interface PlacedFile {
  path: string;
  mediaType: MediaType;
  tmdbId: string;
  season: number;
  episodes: number[];
  infoHash: string;
  size: number;
  modifiedAt: Date;
}

/**
 * A library folder that cannot be read, or that is empty while files are
 * indexed in it: taken for a disk that is not mounted, so nothing is forgotten
 * or written there. Routes answer it with 503.
 */
export class LibraryUnavailableError extends ServiceUnavailableException {}

/**
 * The index of the library: its settings and folders, the rows of the
 * files that are on disk, and what an admin sees of a folder. The scans
 * bring the rows in line with the disk, the imports add to them, and the
 * playback serves them. The rows are written here and nowhere else
 * (`upsertFiles`, `indexImportedFile`, `setManaged`, `forgetFiles`, and
 * `holdFiles`, `letGoOfFiles` and `setHeldFiles` for the held stamp), and
 * every one of those writes tells the clients that show the title.
 *
 * Whether a file is held is what the library is told, by whoever holds
 * files: a new row is not held, and a managed file that is not held is the
 * cleanup's to delete.
 */
@Injectable()
export class LibraryService {
  constructor(
    private readonly em: EntityManager,
    private readonly settingsService: SettingsService,
    private readonly metadataService: MetadataService,
    private readonly jobs: JobsService,
    private readonly events: EventsService,
  ) {}

  /** The library folders, the cleanup schedule and the disk limit */
  getSettings(): Promise<LibrarySettingsDto> {
    return this.settingsService.getOrCreateValue(
      LIBRARY_SETTINGS_KEY,
      DEFAULT_LIBRARY_SETTINGS,
    );
  }

  /**
   * Whether a disk the files go to, the download directory or a library
   * folder, is at the limit of the settings
   */
  async isDiskFull(): Promise<boolean> {
    const settings = await this.getSettings();
    const { maxDiskUsagePercent } = settings;
    if (maxDiskUsagePercent === null) return false;

    const paths = new Set([
      DOWNLOADS_DIR,
      ...libraryFolderPaths(settings.seriesFolders),
      ...libraryFolderPaths(settings.movieFolders),
    ]);
    for (const diskPath of paths) {
      // A path that cannot be measured, as one that is not there, is left out
      const disk = await measureDisk(diskPath);
      if (disk && disk.usedPercent >= maxDiskUsagePercent) return true;
    }

    return false;
  }

  /**
   * Sets the library folders, the cleanup schedule and the disk limit.
   * Removing a folder that has indexed files in it forgets them, and their
   * requests download them again, so it takes `forgetFiles`.
   */
  async updateSettings(
    settings: LibrarySettingsDto,
    { forgetFiles = false }: { forgetFiles?: boolean } = {},
  ): Promise<LibrarySettingsDto> {
    if (!Object.values(CleanupSchedule).includes(settings.cleanup)) {
      throw new BadRequestException(
        `cleanup must be one of ${Object.values(CleanupSchedule).join(', ')}`,
      );
    }
    const maxDiskUsagePercent = settings.maxDiskUsagePercent ?? null;
    if (
      maxDiskUsagePercent !== null &&
      !(
        typeof maxDiskUsagePercent === 'number' &&
        maxDiskUsagePercent >= 0 &&
        maxDiskUsagePercent <= 100
      )
    ) {
      throw new BadRequestException(
        'maxDiskUsagePercent must be null or a number from 0 to 100',
      );
    }
    const value: LibrarySettingsDto = {
      movieFolders: await this.validateFolders(settings.movieFolders, 'movie'),
      seriesFolders: await this.validateFolders(
        settings.seriesFolders,
        'series',
      ),
      cleanup: settings.cleanup,
      maxDiskUsagePercent,
    };
    const shared = libraryFolderPaths(value.movieFolders).find(
      (folder) => folder in value.seriesFolders,
    );
    if (shared) {
      throw new BadRequestException(
        `A folder cannot hold both movies and series: ${shared}`,
      );
    }

    const current = await this.getSettings();
    const kept = [
      ...libraryFolderPaths(value.movieFolders),
      ...libraryFolderPaths(value.seriesFolders),
    ];
    const removed = [
      ...libraryFolderPaths(current.movieFolders),
      ...libraryFolderPaths(current.seriesFolders),
    ].filter((folder) => !kept.includes(folder));
    // A folder inside a removed one can stay
    const forgotten = [
      ...new Map(
        (
          await Promise.all(
            removed.map((folder) => this.findFilesInside(folder)),
          )
        )
          .flat()
          .filter(
            (file) => !kept.some((folder) => isInsideFolder(file.path, folder)),
          )
          .map((file) => [file.id, file]),
      ).values(),
    ];
    if (forgotten.length && !forgetFiles) {
      throw new BadRequestException(
        `${forgotten.length} indexed files are in the folders that are removed. Removing them forgets the files, and their requests download them again`,
      );
    }

    // The files are forgotten with the folders they were in, or not at all
    return transactional(this.em, async (tx) => {
      await this.forgetFiles(tx, forgotten);
      const saved = await this.settingsService.saveValueIn(
        tx,
        LIBRARY_SETTINGS_KEY,
        value,
      );
      // Imports that wait for a folder that was missing or unreadable
      await this.jobs.runNow(tx, 'requests.importTorrentItem');
      // Requests held back by the limit may fit the new one
      if (current.maxDiskUsagePercent !== maxDiskUsagePercent) {
        await this.jobs.enqueue(tx, 'requests.sweepRequests', {});
      }

      return saved;
    });
  }

  /** The folders of a type by their resolved paths, exactly one of them primary when there are any */
  private async validateFolders(
    folders: unknown,
    kind: 'movie' | 'series',
  ): Promise<Record<string, LibraryFolderDto>> {
    if (
      typeof folders !== 'object' ||
      folders === null ||
      Array.isArray(folders) ||
      Object.values(folders).some(
        (folder) => typeof folder?.primary !== 'boolean',
      )
    ) {
      throw new BadRequestException(
        `${kind}Folders must map paths to { primary: boolean }`,
      );
    }
    const entries = Object.entries(folders as Record<string, LibraryFolderDto>);
    if (
      entries.length &&
      entries.filter(([, folder]) => folder.primary).length !== 1
    ) {
      throw new BadRequestException(
        `Exactly one ${kind} folder must be primary`,
      );
    }

    const resolved: Record<string, LibraryFolderDto> = {};
    for (const [folder, { primary }] of entries) {
      if (!folder) throw new BadRequestException('A folder path is empty');
      const resolvedPath = path.resolve(folder);
      const stats = await fs.stat(resolvedPath).catch(() => undefined);
      if (!stats?.isDirectory()) {
        throw new BadRequestException(`Not a directory: ${folder}`);
      }
      if (resolvedPath in resolved) {
        throw new BadRequestException(`Listed twice: ${folder}`);
      }
      resolved[resolvedPath] = { primary };
    }

    return resolved;
  }

  /** What a library folder holds, movies or series */
  async getLibraryFolderType(folder: string): Promise<MediaType> {
    const { movieFolders, seriesFolders } = await this.getSettings();

    if (libraryFolderPaths(seriesFolders).includes(folder)) {
      return MediaType.Series;
    }
    if (libraryFolderPaths(movieFolders).includes(folder)) {
      return MediaType.Movie;
    }
    throw new BadRequestException('Not a library folder');
  }

  /**
   * What is in a library folder. A folder that cannot be read, or that is
   * empty while files are indexed in it, is taken for a disk that is not
   * mounted: nothing is read from it, so that no file is forgotten and
   * nothing is written where the disk belongs.
   */
  async readAvailableLibraryFolder(folder: string): Promise<Dirent[]> {
    const unavailable = (reason: string) =>
      new LibraryUnavailableError(
        `Library folder "${folder}" is not available: ${reason}`,
      );

    const entries = await readDirectory(folder).catch((error) => {
      throw unavailable(describeError(error));
    });
    if (!entries.length && (await this.em.count(MediaFile, isInside(folder)))) {
      throw unavailable('it is empty, but files are indexed in it');
    }

    return entries;
  }

  /** The name of a title and what tells its folders, from the cached metadata */
  async getTitleMatch(
    mediaType: MediaType,
    tmdbId: string,
  ): Promise<{ name: string; match: TitleMatch }> {
    if (mediaType === MediaType.Movie) {
      const metadata = await this.metadataService.getMovieByTmdbId(tmdbId);
      if (!metadata) throw new NotFoundException('Movie not found');

      const movie = metadata.tmdbMovie;

      return {
        name: movie.title,
        match: {
          tmdbId,
          imdbId: movie.imdb_id ?? movie.external_ids?.imdb_id,
          ...titleNamesOfMovie(movie),
        },
      };
    }

    const metadata = await this.metadataService.getSeriesByTmdbId(tmdbId);
    if (!metadata) throw new NotFoundException('Series not found');

    const series = metadata.tmdbSeries;

    return {
      name: series.name,
      match: {
        tmdbId,
        imdbId: series.external_ids?.imdb_id,
        tvdbId: series.external_ids?.tvdb_id
          ? String(series.external_ids.tvdb_id)
          : undefined,
        ...titleNamesOfSeries(series),
      },
    };
  }

  /** The folders of a title in the library folders, by their names */
  async findTitleFolders(
    folders: string[],
    match: TitleMatch,
  ): Promise<string[]> {
    const titleFolders: string[] = [];

    for (const folder of folders) {
      for (const entry of await this.readAvailableLibraryFolder(folder)) {
        if (!(await isDirectory(entry, folder))) continue;
        if (!folderMatchesTitle(parseMediaFolderName(entry.name), match))
          continue;

        titleFolders.push(path.join(folder, entry.name));
      }
    }

    return titleFolders;
  }

  async findFile(id: string): Promise<MediaFile> {
    const file = await this.em.findOne(MediaFile, { id });
    if (!file) throw new NotFoundException('File not found');

    return file;
  }

  /** The files among the given ids that are in the index, in the caller's entity manager */
  async findFiles(em: EntityManager, ids: string[]): Promise<MediaFile[]> {
    if (!ids.length) return [];

    return em.find(MediaFile, { id: { $in: ids } });
  }

  /**
   * The version of a torrent for a movie or an episode that is in the
   * library, the first by path, in the caller's entity manager
   */
  async findVersion(
    em: EntityManager,
    infoHash: string,
    media: Target,
  ): Promise<MediaFile | undefined> {
    const version = await em.findOne(
      MediaFile,
      {
        mediaType: media.mediaType,
        tmdbId: media.tmdbId,
        infoHash,
        season: media.season,
        episode: { $lte: media.episode },
        lastEpisode: { $gte: media.episode },
      },
      { orderBy: { path: 'asc' } },
    );

    return version ?? undefined;
  }

  /** The indexed files of a title, as of its last scan, by path */
  findFilesOfTitle(mediaType: MediaType, tmdbId: string): Promise<MediaFile[]> {
    return this.em.find(
      MediaFile,
      { mediaType, tmdbId },
      { orderBy: { path: 'asc' } },
    );
  }

  findFilesInside(dir: string): Promise<MediaFile[]> {
    return this.em.find(MediaFile, isInside(dir));
  }

  /** The indexed file at a path, or the indexed files inside the directory there */
  async findFilesAt(entryPath: string): Promise<MediaFile[]> {
    const file = await this.em.findOne(MediaFile, { path: entryPath });

    return file ? [file] : this.findFilesInside(entryPath);
  }

  /** The titles that have managed files that no request holds: what the cleanup deletes is of them */
  findTitlesWithManagedFilesNotHeld(): Promise<Title[]> {
    return this.em
      .createQueryBuilder(MediaFile)
      .select(['mediaType', 'tmdbId'], true)
      .where({ managed: true, unheldSince: { $ne: null } })
      .execute<Title[]>();
  }

  /** The managed files that no request holds, by path: what the cleanup would delete now */
  findManagedFilesNotHeld(): Promise<MediaFile[]> {
    return this.em.find(
      MediaFile,
      { managed: true, unheldSince: { $ne: null } },
      { orderBy: { path: 'asc' } },
    );
  }

  /**
   * Writes the rows of the found files that are new or changed. A new row is
   * an external file. A row keeps its id and where the file came from, and a
   * managed row stays as it was imported, because that is what a cleanup
   * checks before it deletes the file.
   */
  async upsertFiles(
    mediaType: MediaType,
    found: IndexableFile[],
    indexed: MediaFile[],
  ): Promise<{ added: number; updated: number }> {
    const indexedByPath = new Map(indexed.map((file) => [file.path, file]));
    const changed = found.filter((file) => {
      const current = indexedByPath.get(file.path);
      if (current?.managed) return false;

      return (
        !current ||
        current.mediaType !== mediaType ||
        current.tmdbId !== file.tmdbId ||
        current.size !== file.size ||
        current.modifiedAt.getTime() !== file.modifiedAt.getTime() ||
        current.season !== file.season ||
        current.episode !== file.episode ||
        current.lastEpisode !== file.lastEpisode
      );
    });

    for (let i = 0; i < changed.length; i += INDEX_BATCH_SIZE) {
      await this.em
        .createQueryBuilder(MediaFile)
        .insert(
          changed.slice(i, i + INDEX_BATCH_SIZE).map((file) => ({
            id: randomUUID(),
            path: file.path,
            mediaType,
            tmdbId: file.tmdbId,
            season: file.season,
            episode: file.episode,
            lastEpisode: file.lastEpisode,
            size: file.size,
            modifiedAt: file.modifiedAt,
            managed: false,
            unheldSince: new Date(),
            createdAt: new Date(),
          })),
        )
        // Also a managed row that was not read: of another title, or imported since
        .onConflict('path')
        .merge([...INDEXED_FIELDS])
        .where({ managed: false })
        .execute();
    }

    this.filesChanged(
      changed.map((file) => ({ mediaType, tmdbId: file.tmdbId })),
    );
    const added = changed.filter((file) => !indexedByPath.has(file.path));

    return { added: added.length, updated: changed.length - added.length };
  }

  /**
   * Indexes a file that an import put into the library as a managed
   * version; a rerun changes nothing. A new row is not held: the caller
   * says who holds the file in the same transaction, or the next cleanup
   * deletes it.
   */
  async indexImportedFile(
    tx: Transaction,
    file: PlacedFile,
  ): Promise<MediaFile> {
    await tx
      .createQueryBuilder(MediaFile)
      .insert({
        id: randomUUID(),
        path: file.path,
        mediaType: file.mediaType,
        tmdbId: file.tmdbId,
        season: file.season,
        episode: Math.min(...file.episodes),
        lastEpisode: Math.max(...file.episodes),
        size: file.size,
        modifiedAt: file.modifiedAt,
        infoHash: file.infoHash,
        managed: true,
        unheldSince: new Date(),
        createdAt: new Date(),
      })
      // A scan of the title or of its folder can have indexed the file already
      .onConflict('path')
      .merge([...INDEXED_FIELDS, 'infoHash', 'managed'])
      .execute();
    this.filesChanged([file]);

    return tx.findOneOrFail(MediaFile, { path: file.path });
  }

  /**
   * Marks indexed files managed, so that the cleanup may delete them when
   * no request holds them, or external, so that it never does. How many
   * rows that changed
   */
  async setManaged(files: MediaFile[], managed: boolean): Promise<number> {
    if (!files.length) return 0;

    const changed = await this.em.nativeUpdate(
      MediaFile,
      { id: { $in: files.map((file) => file.id) } },
      { managed },
    );
    this.filesChanged(files);

    return changed;
  }

  /**
   * Forgets indexed files, in the caller's transaction, and has the
   * requests swept: the ones that had the files find them gone, let go of
   * them and download them again
   */
  async forgetFiles(tx: Transaction, files: MediaFile[]): Promise<void> {
    if (!files.length) return;

    await tx.nativeDelete(MediaFile, {
      id: { $in: files.map((file) => file.id) },
    });
    this.filesChanged(files);
    await this.jobs.enqueue(tx, 'requests.sweepRequests', {});
  }

  /** Says that the files are held, in the caller's transaction: the cleanup leaves them */
  holdFiles(tx: Transaction, mediaFileIds: string[]): Promise<void> {
    return this.writeHeld(tx, mediaFileIds, true);
  }

  /** Says that nothing holds the files any more, in the caller's transaction */
  letGoOfFiles(tx: Transaction, mediaFileIds: string[]): Promise<void> {
    return this.writeHeld(tx, mediaFileIds, false);
  }

  /**
   * Says which files are held, of all of them and in the caller's
   * transaction: the given ones are, and no other file is. A stamp that is
   * right already stays as it is.
   */
  async setHeldFiles(tx: Transaction, mediaFileIds: string[]): Promise<void> {
    await this.writeHeld(tx, mediaFileIds, true);

    const held = new Set(mediaFileIds);
    const saidHeld = await tx.find(
      MediaFile,
      { unheldSince: null },
      { fields: ['id'] },
    );
    await this.writeHeld(
      tx,
      saidHeld.map((file) => file.id).filter((id) => !held.has(id)),
      false,
    );
  }

  /** Stamps the files among the given ones whose stamp says otherwise */
  private async writeHeld(
    tx: Transaction,
    mediaFileIds: string[],
    held: boolean,
  ): Promise<void> {
    if (!mediaFileIds.length) return;

    const changed = await tx.find(
      MediaFile,
      {
        id: { $in: mediaFileIds },
        unheldSince: held ? { $ne: null } : null,
      },
      { fields: ['id', 'mediaType', 'tmdbId'] },
    );
    if (!changed.length) return;

    await tx.nativeUpdate(
      MediaFile,
      { id: { $in: changed.map((file) => file.id) } },
      { unheldSince: held ? null : new Date() },
    );
    this.filesChanged(changed);
  }

  /** Tells the clients that show the titles of files that the index of the titles changed */
  private filesChanged(files: Title[]): void {
    const titles = new Map(
      files.map(({ mediaType, tmdbId }) => [
        `${mediaType}:${tmdbId}`,
        { mediaType, tmdbId },
      ]),
    );
    for (const title of titles.values()) {
      this.events.emit({ type: 'library', data: title });
    }
  }

  /**
   * Everything in a library folder: its directories and files with their
   * sizes, a directory before what is in it. Symbolic links are listed, not
   * followed. A file that is indexed says so.
   */
  async getLibraryEntries(folder: string): Promise<LibraryEntryDto[]> {
    await this.getLibraryFolderType(folder);
    await this.readAvailableLibraryFolder(folder);

    const entries: LibraryEntryDto[] = [];
    const walk = async (dir: string, entry?: LibraryEntryDto) => {
      const dirents = await fs
        .readdir(dir, { withFileTypes: true })
        .catch((error) => {
          // The folder itself has to be readable, a directory in it is listed as it is
          if (!entry) throw error;
          entry.error = describeError(error);
          return [];
        });

      for (const dirent of dirents.sort(byName)) {
        const entryPath = path.join(dir, dirent.name);
        const isDirectory = dirent.isDirectory();
        const child: LibraryEntryDto = {
          path: relativePath(folder, entryPath),
          isDirectory,
          size: 0,
        };

        entries.push(child);
        if (isDirectory) await walk(entryPath, child);
      }
    };
    await walk(folder);

    const indexed = new Map(
      (await this.findFilesInside(folder)).map((file) => [file.path, file]),
    );
    const files = entries.filter((entry) => !entry.isDirectory);
    for (let i = 0; i < files.length; i += STAT_BATCH_SIZE) {
      await Promise.all(
        files.slice(i, i + STAT_BATCH_SIZE).map(async (entry) => {
          const entryPath = path.join(folder, ...entry.path.split('/'));
          // A link that leads nowhere has no size either
          const stats = await fs.stat(entryPath).catch((error) => {
            entry.error = describeError(error);
            return undefined;
          });
          const file = indexed.get(entryPath);

          entry.size = stats?.isFile() ? stats.size : 0;
          entry.mediaFileId = file?.id;
          entry.managed = file?.managed;
        }),
      );
    }

    return entries;
  }

  /**
   * The absolute paths of entries of a library folder that exist, without the
   * ones that are inside another one of them. An entry is something inside
   * the folder that no symbolic link leads to.
   */
  async validateLibraryEntries(
    folder: string,
    paths: string[],
  ): Promise<string[]> {
    await this.getLibraryFolderType(folder);
    if (
      !Array.isArray(paths) ||
      paths.some((entry) => typeof entry !== 'string' || !entry)
    ) {
      throw new BadRequestException('Paths must be a list of paths');
    }

    const realFolder = await fs.realpath(folder);
    const resolved = new Set<string>();
    for (const entry of paths) {
      const entryPath = path.resolve(folder, ...entry.split('/'));
      if (!isInsideFolder(entryPath, folder)) {
        throw new BadRequestException(`Not in the library folder: ${entry}`);
      }

      if (!(await entryExists(entryPath))) continue;

      const parent = await fs.realpath(path.dirname(entryPath));
      if (parent !== realFolder && !isInsideFolder(parent, realFolder)) {
        throw new BadRequestException(`Not in the library folder: ${entry}`);
      }

      resolved.add(entryPath);
    }

    const isInsideAnother = (entryPath: string) => {
      for (
        let dir = path.dirname(entryPath);
        isInsideFolder(dir, folder);
        dir = path.dirname(dir)
      ) {
        if (resolved.has(dir)) return true;
      }

      return false;
    };

    return [...resolved].filter((entryPath) => !isInsideAnother(entryPath));
  }

  /** The indexed files among entries of a library folder */
  async findLibraryEntryFiles(
    folder: string,
    paths: string[],
  ): Promise<MediaFile[]> {
    const files: MediaFile[] = [];
    for (const entryPath of await this.validateLibraryEntries(folder, paths)) {
      files.push(...(await this.findFilesAt(entryPath)));
    }

    return files;
  }

  /**
   * Marks the indexed files among entries of a library folder managed, so
   * that the cleanup may delete them when no request holds them, or
   * external, so that it never does
   */
  async setLibraryEntriesManaged(
    folder: string,
    paths: string[],
    managed: boolean,
  ): Promise<{ changed: number }> {
    const files = (await this.findLibraryEntryFiles(folder, paths)).filter(
      (file) => file.managed !== managed,
    );

    return { changed: await this.setManaged(files, managed) };
  }
}

/** The condition for the files inside a directory */
const isInside = (dir: string) => ({
  path: {
    $gte: dir + path.sep,
    // The character after the separator ends the range of what is inside
    $lt: dir + String.fromCharCode(path.sep.charCodeAt(0) + 1),
  },
});
