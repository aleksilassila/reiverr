import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import * as path from 'node:path';
import {
  createLibraryFixture,
  LibraryFixture,
} from '../../test/library-fixture.js';
import { DeletionService } from './deletion.service.js';
import { LibraryEntriesService } from './library-entries.service.js';
import { CleanupSchedule } from './library.dto.js';
import { LibraryService } from './library.service.js';

describe('LibraryService', () => {
  let fixture: LibraryFixture;
  let library: LibraryService;
  let libraryEntries: LibraryEntriesService;
  let deletion: DeletionService;
  let root: string;
  let folder: string;
  let request: LibraryFixture['request'];
  let write: LibraryFixture['write'];
  let indexed: LibraryFixture['indexed'];
  let importEpisode: LibraryFixture['importEpisode'];
  let scanSeries: LibraryFixture['scanSeries'];

  beforeEach(async () => {
    fixture = await createLibraryFixture();
    ({
      libraryService: library,
      deletion,
      root,
      library: folder,
      request,
      write,
      indexed,
      importEpisode,
      scanSeries,
    } = fixture);
    libraryEntries = new LibraryEntriesService(library);
  });

  afterEach(() => fixture.close());

  it('removes a library folder that has indexed files only when it may forget them', async () => {
    write('tv/Test Show (2020)/Season 1/Test Show - S01E01.mkv');
    await scanSeries();
    const other = path.join(root, 'other');
    mkdirSync(other);
    const move = (forgetFiles?: boolean) =>
      request(() =>
        library.updateSettings(
          {
            movieFolders: {},
            seriesFolders: { [other]: { primary: true } },
            cleanup: CleanupSchedule.Daily,
            maxDiskUsagePercent: null,
          },
          { forgetFiles },
        ),
      );

    await expect(move()).rejects.toThrow(BadRequestException);
    expect(await indexed()).toHaveLength(1);

    await move(true);
    expect(await indexed()).toEqual([]);
  });

  it('keeps the folders by their resolved paths, exactly one of them primary', async () => {
    const other = path.join(root, 'other');
    mkdirSync(other);
    const save = (seriesFolders: Record<string, { primary: boolean }>) =>
      request(() =>
        library.updateSettings({
          movieFolders: {},
          seriesFolders,
          cleanup: CleanupSchedule.Daily,
          maxDiskUsagePercent: null,
        }),
      );

    await expect(
      save({ [folder]: { primary: true }, [other]: { primary: true } }),
    ).rejects.toThrow('Exactly one series folder must be primary');
    await expect(
      save({ [folder]: { primary: false }, [other]: { primary: false } }),
    ).rejects.toThrow('Exactly one series folder must be primary');
    await expect(
      save({ [folder]: { primary: true }, [`${folder}/`]: { primary: false } }),
    ).rejects.toThrow('Listed twice');
    await expect(
      save({ [path.join(root, 'missing')]: { primary: true } }),
    ).rejects.toThrow('Not a directory');

    await expect(
      request(() =>
        library.updateSettings({
          movieFolders: { [other]: { primary: true } },
          seriesFolders: { [other]: { primary: true } },
          cleanup: CleanupSchedule.Daily,
          maxDiskUsagePercent: null,
        }),
      ),
    ).rejects.toThrow('A folder cannot hold both movies and series');

    const saved = await save({
      [`${other}/`]: { primary: true },
      [folder]: { primary: false },
    });
    expect(saved.seriesFolders).toEqual({
      [other]: { primary: true },
      [folder]: { primary: false },
    });
    expect((await save({})).seriesFolders).toEqual({});
  });

  it('is full at the disk limit, and never without one, leaving out a folder that is not there', async () => {
    // The movie folder goes without the service, which forgets nothing
    const withLimit = async (maxDiskUsagePercent: number | null) => {
      await request(() =>
        fixture.settings.saveValue('library', {
          movieFolders: { [path.join(root, 'missing')]: { primary: true } },
          seriesFolders: { [folder]: { primary: true } },
          cleanup: CleanupSchedule.Daily,
          maxDiskUsagePercent,
        }),
      );

      return request(() => library.isDiskFull());
    };

    expect(await withLimit(null)).toBe(false);
    expect(await withLimit(100)).toBe(false);
    expect(await withLimit(0)).toBe(true);
  });

  describe('a library folder that is not available', () => {
    const disk = () => path.join(root, 'disk');
    const attempts = [
      () => scanSeries(),
      () => importEpisode(path.join(root, 'downloads/S01E03.mkv'), [3]),
      () => request(() => libraryEntries.getLibraryEntries(folder)),
    ];

    const fillLibrary = async () => {
      write('tv/Test Show (2020) [tmdbid-100]/Season 1/Test Show - S01E02.mkv');
      await importEpisode(write('downloads/S01E01.mkv'), [1]);
      write('downloads/S01E03.mkv');
      await scanSeries();

      return indexed();
    };

    it('keeps the index of a folder that is empty and writes nothing to it', async () => {
      const before = await fillLibrary();
      expect(before.map((file) => file.managed)).toEqual([true, false]);

      // The disk is not mounted: its folder is there with nothing in it
      renameSync(folder, disk());
      mkdirSync(folder);
      writeFileSync(path.join(folder, '.DS_Store'), '');

      for (const attempt of attempts) {
        await expect(attempt()).rejects.toThrow(ServiceUnavailableException);
      }
      await expect(
        request(() => deletion.deleteManagedFile(before[0].id, 'a test')),
      ).rejects.toThrow('it is empty, but files are indexed in it');
      expect(readdirSync(folder)).toEqual(['.DS_Store']);
      expect(await indexed()).toEqual(before);

      // Mounted again, the files are what they were
      rmSync(folder, { recursive: true });
      renameSync(disk(), folder);

      expect((await scanSeries()).map((file) => file.id)).toEqual(
        before.map((file) => file.id),
      );
      expect(await indexed()).toEqual(before);
    });

    it('keeps the index of a folder that is missing', async () => {
      const before = await fillLibrary();
      renameSync(folder, disk());

      for (const attempt of attempts) {
        await expect(attempt()).rejects.toThrow(ServiceUnavailableException);
      }
      await expect(
        request(() => deletion.deleteManagedFile(before[0].id, 'a test')),
      ).rejects.toThrow('ENOENT: no such file or directory');
      expect(existsSync(folder)).toBe(false);
      expect(await indexed()).toEqual(before);
    });

    it('reads an empty folder that nothing is indexed in', async () => {
      expect(await scanSeries()).toEqual([]);
      expect(
        await request(() => libraryEntries.getLibraryEntries(folder)),
      ).toEqual([]);
    });

    it('forgets the files of a series whose folder is gone from a folder that has others', async () => {
      await fillLibrary();
      write('tv/Another Show (2020)/Season 1/Another Show - S01E01.mkv');
      rmSync(path.join(folder, 'Test Show (2020) [tmdbid-100]'), {
        recursive: true,
      });

      expect(await scanSeries()).toEqual([]);
      expect(await indexed()).toEqual([]);
    });
  });
});
