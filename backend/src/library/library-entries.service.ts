import { BadRequestException, Injectable } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';
import { byName, entryExists, STAT_BATCH_SIZE } from './disk.utils.js';
import { LibraryEntryDto } from './library.dto.js';
import { LibraryService } from './library.service.js';
import {
  describeError,
  isInsideFolder,
  relativePath,
} from './library.utils.js';
import { MediaFile } from './media-file.entity.js';

/**
 * What an admin sees of a library folder on the server page: everything in
 * it, with the indexed files among it, and the entries they select to
 * delete, request or mark managed
 */
@Injectable()
export class LibraryEntriesService {
  constructor(private readonly libraryService: LibraryService) {}

  /**
   * Everything in a library folder: its directories and files with their
   * sizes, a directory before what is in it. Symbolic links are listed, not
   * followed. A file that is indexed says so.
   */
  async getLibraryEntries(folder: string): Promise<LibraryEntryDto[]> {
    await this.libraryService.getLibraryFolderType(folder);
    await this.libraryService.readAvailableLibraryFolder(folder);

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
      (await this.libraryService.findFilesInside(folder)).map((file) => [
        file.path,
        file,
      ]),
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
    await this.libraryService.getLibraryFolderType(folder);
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
      files.push(...(await this.libraryService.findFilesAt(entryPath)));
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

    return { changed: await this.libraryService.setManaged(files, managed) };
  }
}
