import { EntityManager } from '@mikro-orm/sqlite';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { MediaType, Pair, pairOf, targetOf } from '../common/common.dto.js';
import { parseEpisodeNumbers } from '../common/file-name.utils.js';
import { Transaction, transactional } from '../common/transaction.utils.js';
import { DownloadsService } from '../downloads/downloads.service.js';
import { EventsService } from '../events/events.service.js';
import { JobPayloads } from '../jobs/job-types.js';
import { JobsService } from '../jobs/jobs.service.js';
import { DeletionService } from '../library/deletion.service.js';
import { ImportService } from '../library/import.service.js';
import { DeleteLibraryEntriesResultDto } from '../library/library.dto.js';
import { LibraryService, PlacedFile } from '../library/library.service.js';
import { coversMedia } from '../library/library.utils.js';
import type { MediaFile } from '../library/media-file.entity.js';
import { MetadataService } from '../metadata/metadata.service.js';
import { FulfilmentError, RequestBinding } from './request-binding.entity.js';
import { expectedBytes } from './request-binding.utils.js';
import { RequestsService, RequestWithSource } from './requests.service.js';
import { isActive, ResolvedSource } from './request-source.utils.js';
import { StorageService } from './storage.service.js';

/** What a binding is to say, in the columns that change */
interface BindingChange {
  torrentItemId: string | null;
  /** With a torrent item: what its download is expected to take */
  pendingBytes?: number | null;
  /** Unchanged when left out */
  mediaFileId?: string | null;
  error: FulfilmentError | null;
  /** With an error: the same for people to read */
  errorMessage?: string | null;
}

/** Bound to nothing, which is no binding at all */
const NOTHING: BindingChange = {
  torrentItemId: null,
  mediaFileId: null,
  error: null,
};

/** What a binding says of a request that does not fit the quota of its user, which keeps nothing */
const OVER_QUOTA: BindingChange = {
  torrentItemId: null,
  mediaFileId: null,
  error: FulfilmentError.OverQuota,
  errorMessage: 'Over quota',
};

/** What a binding says of a download that waits for room on a disk, which keeps nothing */
const DISK_FULL: BindingChange = {
  torrentItemId: null,
  mediaFileId: null,
  error: FulfilmentError.DiskFull,
  errorMessage: 'Disk full',
};

/**
 * Fulfils requests: gives an active request the file it wants from the
 * library, or has downloads get it, as far as the quota of its user and
 * the disk limit allow. The binding of a request is what it waits for or
 * has, and this service is its only writer. It reads the requests and
 * their sources through `RequestsService`, which knows nothing of it, and
 * calls downloads and the library with its transaction; they tell it what
 * happened through the jobs it defines.
 *
 * `requests.reconcileBinding` decides what a request gets, whatever
 * changed. `requests.importTorrentItem`, which downloads enqueues for every
 * complete torrent item, has the library place the file and gives it to
 * the bindings of the torrent item, or keeps the failure on them.
 * `requests.sweepRequests` has every request looked at again that may have
 * something to get or to let go of: the active ones that are bound to
 * nothing, which is how a request that was held back gets what it wants
 * once there is room, and the bindings whose request or file is gone.
 * Every write of a binding tells the clients of the user of its request,
 * who read how their requests are fulfilled with their requests.
 *
 * A request holds its file through its binding, and the library is told
 * which files are held: with every write that changes the file of a
 * binding, for the files of that write, and of every file by the sweep.
 */
@Injectable()
export class FulfilmentService implements OnModuleInit {
  private readonly logger = new Logger(FulfilmentService.name);

  constructor(
    private readonly em: EntityManager,
    private readonly jobs: JobsService,
    private readonly requestsService: RequestsService,
    private readonly downloadsService: DownloadsService,
    private readonly libraryService: LibraryService,
    private readonly importService: ImportService,
    private readonly deletionService: DeletionService,
    private readonly metadataService: MetadataService,
    private readonly storage: StorageService,
    private readonly events: EventsService,
  ) {}

  onModuleInit() {
    this.jobs.define('requests.reconcileBinding', {
      concurrency: 4,
      retry: true,
      run: ({ requestId }) => this.reconcileBinding(requestId),
    });
    this.jobs.define('requests.importTorrentItem', {
      concurrency: 2,
      retry: true,
      // A library that was not mounted is noticed soon after it is again
      maxRetryDelay: 5 * 60 * 1000,
      run: (payload) => this.importTorrentItem(payload),
    });
    this.jobs.define('requests.sweepRequests', {
      run: () => this.sweep(),
    });
  }

  /**
   * Has the sweep run, in the caller's transaction when it has one, when
   * room may have been made here: a binding let go of a file or a torrent item,
   * or an import settled what a request takes. Downloads, the library and
   * users enqueue the job themselves when they delete files or data, forget
   * files, or set a quota or the disk limit.
   */
  private sweepLater(em: EntityManager): Promise<void> {
    return this.jobs.enqueue(em, 'requests.sweepRequests', {});
  }

  /**
   * Has every active request that is bound to nothing looked at, in user,
   * title and episode order, and every binding whose request is gone or
   * whose file the library forgot. A request that was held back by the
   * quota of its user or by the disk limit has only that error on its
   * binding, so this is how it gets what it wants once there is room. A
   * request that is not active is left alone: the change that makes it
   * active has it looked at.
   *
   * And tells the library of every file whether it is held, so that a
   * stamp that is wrong, whatever made it so, is right by the next cleanup.
   *
   * Which requests have nothing and which bindings have no request are
   * joins of the bindings and the requests; whether a request is active the
   * intent says.
   */
  async sweep(): Promise<void> {
    await transactional(this.em, async (tx) => {
      const withNothing: { id: string }[] = await tx.execute(
        `select r.id from request r
         left join request_binding b on b.request_id = r.id
         where b.torrent_item_id is null and b.media_file_id is null`,
      );
      const unbound = await this.requestsService.findActiveRequestIds(
        tx,
        withNothing.map((request) => request.id),
      );
      const orphaned: { requestId: string }[] = await tx.execute(
        `select b.request_id as requestId from request_binding b
         where not exists (select 1 from request r where r.id = b.request_id)`,
      );
      const withFile = await tx.find(
        RequestBinding,
        { mediaFileId: { $ne: null } },
        { fields: ['requestId', 'mediaFileId'] },
      );
      const heldFileIds = [
        ...new Set(withFile.map((binding) => binding.mediaFileId)),
      ];
      const indexed = new Set(
        (await this.libraryService.findFiles(tx, heldFileIds)).map(
          (file) => file.id,
        ),
      );
      const forgotten = withFile.filter(
        (binding) => !indexed.has(binding.mediaFileId),
      );

      for (const requestId of new Set([
        ...unbound,
        ...[...orphaned, ...forgotten].map((binding) => binding.requestId),
      ])) {
        await this.jobs.enqueue(tx, 'requests.reconcileBinding', { requestId });
      }
      await this.libraryService.setHeldFiles(tx, heldFileIds);
    });
  }

  /**
   * Deletes what an admin selected in a library folder, and with the files
   * that go the requests that have them: the library deletes and forgets,
   * and the requests go in the transaction that forgets the files of an
   * entry. A request that stayed would download its file again. Download
   * ahead still makes a request with the rule effect `requested` again, and
   * that request gets its source again
   */
  deleteLibraryEntries(
    folder: string,
    paths: string[],
    reason: string,
  ): Promise<DeleteLibraryEntriesResultDto> {
    return this.deletionService.deleteLibraryEntries(
      folder,
      paths,
      reason,
      async (tx, mediaFileIds) => {
        // A reconcile since the files went can have bound them again, so
        // the bindings are read now
        const bindings = await tx.find(
          RequestBinding,
          { mediaFileId: { $in: mediaFileIds } },
          { fields: ['requestId'] },
        );
        await this.requestsService.deleteRequests(
          tx,
          bindings.map((binding) => binding.requestId),
        );
      },
    );
  }

  /** How many requests hold a file, for every file that is held */
  async countByMediaFile(): Promise<Map<string, number>> {
    const bindings = await this.em.find(
      RequestBinding,
      { mediaFileId: { $ne: null } },
      { fields: ['mediaFileId'] },
    );

    const counts = new Map<string, number>();
    for (const { mediaFileId } of bindings) {
      counts.set(mediaFileId, (counts.get(mediaFileId) ?? 0) + 1);
    }

    return counts;
  }

  /**
   * Brings the binding of a request in line with the request and its source.
   *
   * 1. Clear binding if request does not exist
   * 2. Release the torrent item if request is not active
   * 3. If requests a file (`bindFileSource`)
   *      - record error and clear binding if file is not in the library or
   *        not of the episode or the movie
   *      - else bind if user has quota for the file, else record why
   * 4. If requests a torrent (`bindTorrentSource`)
   *      - keep the bound file if it is from the torrent
   *      - else bind the torrent's file in the library if user has quota for
   *        it, else record why
   *      - else keep the download if it is under way, else start it if user
   *        has quota and the disk is not full, else record why
   */
  private async reconcileBinding(requestId: string): Promise<void> {
    // Read and measured outside the transaction: the settings are read
    // outside it, and the disk is not what the transaction keeps consistent
    const diskFull = await this.libraryService.isDiskFull();

    await transactional(this.em, async (tx) => {
      const request = await this.requestsService.readRequestWithSource(
        tx,
        requestId,
      );
      const binding =
        (await tx.findOne(RequestBinding, { requestId })) ?? undefined;

      await this.writeBinding(
        tx,
        requestId,
        binding,
        await this.decideBinding(tx, request, binding, diskFull),
        // The user of a request that is gone was told when it went
        request ? pairOf(request) : undefined,
      );
    });
  }

  /** What the binding of a request is to say, by the request and its source */
  private async decideBinding(
    tx: Transaction,
    request: RequestWithSource | undefined,
    binding: RequestBinding | undefined,
    diskFull: boolean,
  ): Promise<BindingChange> {
    if (!request) return NOTHING;

    if (!isActive(request)) {
      // The file it has stays its own, unless the library forgot it
      const held = await this.heldFile(tx, binding);

      return {
        torrentItemId: null,
        mediaFileId: held?.id ?? null,
        error: null,
      };
    }

    const { source } = request;

    return source.kind === 'file'
      ? this.bindFileSource(tx, request, source, binding)
      : this.bindTorrentSource(tx, request, source, binding, diskFull);
  }

  /**
   * The selected file, when it is in the library, of the episode or the
   * movie, and fits the quota of the user
   */
  private async bindFileSource(
    tx: Transaction,
    request: RequestWithSource,
    source: Extract<ResolvedSource, { kind: 'file' }>,
    binding: RequestBinding | undefined,
  ): Promise<BindingChange> {
    // The movie or the episode the request is for, as the files are keyed
    const media = targetOf(request);
    const [file] = await this.libraryService.findFiles(tx, [
      source.mediaFileId,
    ]);

    if (!file) {
      return {
        torrentItemId: null,
        mediaFileId: null,
        error: FulfilmentError.FileNotInLibrary,
        errorMessage: 'The file is not in the library',
      };
    }
    if (!coversMedia(file, media)) {
      return {
        torrentItemId: null,
        mediaFileId: null,
        error: FulfilmentError.FileNotOfMedia,
        errorMessage:
          media.mediaType === MediaType.Movie
            ? 'The file is not of this movie'
            : 'The file is not of this episode',
      };
    }

    const isHeld = binding?.mediaFileId === file.id;
    if (!isHeld && !(await this.storage.fileFitsQuota(tx, request, file))) {
      return OVER_QUOTA;
    }

    return { torrentItemId: null, mediaFileId: file.id, error: null };
  }

  /**
   * The file of the selected release: the one the request has, the version
   * in the library, or the torrent item it waits for, which is requested of
   * downloads here
   */
  private async bindTorrentSource(
    tx: Transaction,
    request: RequestWithSource,
    source: Extract<ResolvedSource, { kind: 'torrent' }>,
    binding: RequestBinding | undefined,
    diskFull: boolean,
  ): Promise<BindingChange> {
    // The movie or the episode the request is for, as the files are keyed
    const media = targetOf(request);
    const { release, forEpisode } = source;
    const { infoHash } = release;

    // A file it has from this torrent is what it wants. A file from
    // anywhere else is replaced, whether the torrent was picked for the
    // season, the episode or the movie
    const held = await this.heldFile(tx, binding);
    const keepsHeld =
      !!held && coversMedia(held, media) && held.infoHash === infoHash;
    if (keepsHeld) return { torrentItemId: null, error: null };

    // A version from the torrent that is in the library already
    const version = await this.libraryService.findVersion(tx, infoHash, media);
    if (version) {
      return (await this.storage.fileFitsQuota(tx, request, version))
        ? { torrentItemId: null, mediaFileId: version.id, error: null }
        : OVER_QUOTA;
    }

    // The torrent item of its source that it waits for is kept; a torrent
    // item it is to get is a download, gated by what the download is
    // expected to take
    const [waited] = binding?.torrentItemId
      ? await this.downloadsService.findTorrentItems(tx, [
          binding.torrentItemId,
        ])
      : [];
    const keepsTorrentItem =
      !!waited && waited.torrentHash === infoHash && !waited.releasedAt;
    let pendingBytes = binding?.pendingBytes ?? null;
    if (!keepsTorrentItem) {
      // A season's torrent is shared by its episodes
      const counts = forEpisode
        ? undefined
        : await this.metadataService.getEpisodeCounts(tx, media.tmdbId);
      const bytes = expectedBytes(
        release.size,
        forEpisode,
        counts?.get(media.season),
      );
      if (!(await this.storage.fitsQuota(tx, request, bytes))) {
        return OVER_QUOTA;
      }
      if (diskFull) return DISK_FULL;
      pendingBytes = bytes;
    }

    await this.downloadsService.getOrCreateTorrent(tx, release);
    const torrentItem = await this.downloadsService.requestTorrentItem(
      tx,
      infoHash,
      { ...media, onlyVideo: forEpisode },
    );

    return {
      torrentItemId: torrentItem.id,
      pendingBytes,
      mediaFileId: null,
      // An import that failed is tried again by the torrent, not here
      ...(binding?.torrentItemId === torrentItem.id
        ? { error: binding.error ?? null, errorMessage: binding.errorMessage }
        : { error: null }),
    };
  }

  /**
   * Has the library place the complete file of a torrent item and gives it
   * to the requests that waited for the torrent item, which lets the
   * torrent item go. A torrent item that is released or not complete is
   * skipped; a wanted torrent item is always waited for, since a torrent
   * item is released in the transaction that lets go of it. A failure is
   * kept on the requests and the job retries; the next reconcile of the
   * torrent enqueues the import again.
   */
  private async importTorrentItem({
    infoHash,
    torrentItemId,
  }: JobPayloads['requests.importTorrentItem']): Promise<void> {
    const [torrentItem] = await this.downloadsService.findTorrentItems(
      this.em,
      [torrentItemId],
    );
    if (!torrentItem || torrentItem.releasedAt || !torrentItem.completedAt)
      return;

    const file = await this.downloadsService.getTorrentItemFile(
      this.em,
      torrentItemId,
    );
    if (!file)
      throw new Error(`The file of torrent item ${torrentItemId} is not known`);

    // The file is the episodes its name says when those include the wanted
    // one, else the wanted one, so that the library always gets what was
    // wanted; a movie is its own
    const numbers =
      torrentItem.mediaType === MediaType.Series
        ? parseEpisodeNumbers(file.name)
        : undefined;
    const isNamed =
      numbers?.season === torrentItem.season &&
      numbers.episodes.includes(torrentItem.episode);
    let placed: PlacedFile;
    try {
      placed = await this.importService.placeVersion({
        sourcePath: file.path,
        infoHash,
        mediaType: torrentItem.mediaType,
        tmdbId: torrentItem.tmdbId,
        season: torrentItem.season,
        episodes: isNamed ? numbers.episodes : [torrentItem.episode],
        subtitles: file.subtitles.map((subtitle) => ({
          sourcePath: subtitle.path,
          name: subtitle.name,
        })),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Importing "${file.path}" failed: ${message}`);
      await this.torrentItemImportFailed(this.em, torrentItemId, message);
      throw error;
    }

    // Indexed and handed over at once: the row is never a managed file that
    // nothing holds, which a cleanup would delete
    await transactional(this.em, async (tx) => {
      const imported = await this.libraryService.indexImportedFile(tx, placed);
      await this.torrentItemImported(tx, torrentItemId, imported.id);
    });
  }

  /**
   * Gives the file an import placed to every request that waited for the
   * torrent item, and lets the torrent item go, in the import's transaction.
   * What the requests take is settled, which can be less than expected, so the
   * sweep runs.
   */
  private async torrentItemImported(
    tx: Transaction,
    torrentItemId: string,
    mediaFileId: string,
  ): Promise<void> {
    await this.bindingsOfTorrentItemChanged(tx, torrentItemId);
    await tx.nativeUpdate(
      RequestBinding,
      { torrentItemId },
      {
        torrentItemId: null,
        pendingBytes: null,
        mediaFileId,
        error: null,
        errorMessage: null,
        updatedAt: new Date(),
      },
    );
    await this.filesBound(tx, [mediaFileId]);
    await this.downloadsService.releaseTorrentItem(tx, torrentItemId);
    await this.sweepLater(tx);
  }

  /** Keeps the failure of an import on the requests that wait for the torrent item, which the status shows */
  private async torrentItemImportFailed(
    em: EntityManager,
    torrentItemId: string,
    message: string,
  ): Promise<void> {
    await this.bindingsOfTorrentItemChanged(em, torrentItemId);
    await em.nativeUpdate(
      RequestBinding,
      { torrentItemId },
      {
        error: FulfilmentError.ImportFailed,
        errorMessage: `Import failed: ${message}`,
        updatedAt: new Date(),
      },
    );
  }

  /** Tells the users whose requests wait for a torrent item that how the requests are fulfilled changes, with the write that follows */
  private async bindingsOfTorrentItemChanged(
    em: EntityManager,
    torrentItemId: string,
  ): Promise<void> {
    const pairs: Pair[] = await em.execute(
      `select distinct r.user_id as userId, r.media_type as mediaType, r.tmdb_id as tmdbId
       from request_binding b
       join request r on r.id = b.request_id
       where b.torrent_item_id = ?`,
      [torrentItemId],
    );
    for (const pair of pairs) this.bindingChanged(pair);
  }

  /** The file a binding has, as long as its row is in the index */
  private async heldFile(
    em: EntityManager,
    binding: RequestBinding | undefined,
  ): Promise<MediaFile | undefined> {
    if (!binding?.mediaFileId) return undefined;

    const [file] = await this.libraryService.findFiles(em, [
      binding.mediaFileId,
    ]);

    return file;
  }

  /**
   * Tells the library which of the files are held, after a write that
   * changed which bindings have them, in its transaction: held is a file
   * that a binding has, as the rows say now
   */
  private async filesBound(
    tx: Transaction,
    mediaFileIds: (string | null | undefined)[],
  ): Promise<void> {
    const ids = [...new Set(mediaFileIds.flatMap((id) => id ?? []))];
    if (!ids.length) return;

    const bindings = await tx.find(
      RequestBinding,
      { mediaFileId: { $in: ids } },
      { fields: ['mediaFileId'] },
    );
    const held = new Set(bindings.map((binding) => binding.mediaFileId));

    await this.libraryService.holdFiles(
      tx,
      ids.filter((id) => held.has(id)),
    );
    await this.libraryService.letGoOfFiles(
      tx,
      ids.filter((id) => !held.has(id)),
    );
  }

  /**
   * Writes what a binding is to say, when that is not what it says, tells
   * the clients of the user of the request, tells the library when the
   * file of the binding changed, and releases the torrent item the binding
   * waited for when no other binding waits for it. A binding that lets go
   * of a file or a torrent item may make room for a request that was held
   * back, so the sweep runs.
   */
  private async writeBinding(
    tx: Transaction,
    requestId: string,
    current: RequestBinding | undefined,
    change: BindingChange,
    pair: Pair | undefined,
  ): Promise<void> {
    const next = {
      torrentItemId: change.torrentItemId,
      pendingBytes: change.torrentItemId ? (change.pendingBytes ?? null) : null,
      mediaFileId:
        change.mediaFileId === undefined
          ? (current?.mediaFileId ?? null)
          : change.mediaFileId,
      error: change.error,
      errorMessage: change.error ? (change.errorMessage ?? null) : null,
    };
    const isEmpty = !next.torrentItemId && !next.mediaFileId && !next.error;
    const letsGoOfTorrentItem =
      !!current?.torrentItemId && current.torrentItemId !== next.torrentItemId;
    const letsGoOfFile =
      !!current?.mediaFileId && current.mediaFileId !== next.mediaFileId;

    const isSame =
      !!current &&
      (current.torrentItemId ?? null) === next.torrentItemId &&
      (current.pendingBytes ?? null) === next.pendingBytes &&
      (current.mediaFileId ?? null) === next.mediaFileId &&
      (current.error ?? null) === next.error &&
      (current.errorMessage ?? null) === next.errorMessage;
    if ((isSame && !isEmpty) || (!current && isEmpty)) return;

    if (!current) {
      await tx.insert(RequestBinding, {
        requestId,
        ...next,
        updatedAt: new Date(),
      });
    } else if (isEmpty) {
      await tx.nativeDelete(RequestBinding, { requestId });
    } else {
      await tx.nativeUpdate(
        RequestBinding,
        { requestId },
        { ...next, updatedAt: new Date() },
      );
    }
    if (pair) this.bindingChanged(pair);
    if ((current?.mediaFileId ?? null) !== next.mediaFileId) {
      await this.filesBound(tx, [current?.mediaFileId, next.mediaFileId]);
    }
    if (letsGoOfTorrentItem) {
      const { torrentItemId } = current;
      const waiting = await tx.count(RequestBinding, { torrentItemId });
      if (!waiting) {
        await this.downloadsService.releaseTorrentItem(tx, torrentItemId);
      }
    }
    if (letsGoOfTorrentItem || letsGoOfFile) await this.sweepLater(tx);
  }

  /** How the requests of the user for the title are fulfilled changed, which the pages of the title show with the requests */
  private bindingChanged({ userId, mediaType, tmdbId }: Pair): void {
    this.events.emit({ type: 'requests', userId, data: { mediaType, tmdbId } });
  }
}
