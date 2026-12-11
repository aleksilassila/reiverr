import { BadRequestException } from '@nestjs/common';
import { chmodSync, symlinkSync } from 'node:fs';
import * as path from 'node:path';
import {
  createLibraryFixture,
  INFO_HASH,
  LibraryFixture,
} from '../../test/library-fixture.js';
import { LibraryEntriesService } from './library-entries.service.js';

describe('LibraryEntriesService', () => {
  let fixture: LibraryFixture;
  let libraryEntries: LibraryEntriesService;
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
      root,
      library: folder,
      request,
      write,
      indexed,
      importEpisode,
      scanSeries,
    } = fixture);
    libraryEntries = new LibraryEntriesService(fixture.libraryService);
  });

  afterEach(() => fixture.close());

  describe('managing the files of library entries', () => {
    const SHOW = 'Test Show (2020) [tmdbid-100]';

    it('finds the indexed files among entries, and marks them managed or external', async () => {
      const found = write(`tv/${SHOW}/Season 1/Test Show - S01E02.mkv`);
      write(`tv/${SHOW}/Season 1/notes.txt`);
      const imported = await importEpisode(write('downloads/S01E01.mkv'), [1]);
      await scanSeries();

      expect(
        (
          await request(() =>
            libraryEntries.findLibraryEntryFiles(folder, [`${SHOW}/Season 1`]),
          )
        ).map((file) => [file.path, file.managed]),
      ).toEqual([
        [imported, true],
        [found, false],
      ]);
      expect(
        await request(() =>
          libraryEntries.setLibraryEntriesManaged(
            folder,
            [`${SHOW}/Season 1`],
            true,
          ),
        ),
      ).toEqual({ changed: 1 });
      expect((await indexed()).map((file) => file.managed)).toEqual([
        true,
        true,
      ]);

      // Only the one file, and its origin is kept
      const external = await request(() =>
        libraryEntries.setLibraryEntriesManaged(
          folder,
          [`${SHOW}/Season 1/${path.basename(imported)}`],
          false,
        ),
      );
      expect(external).toMatchObject({ changed: 1 });
      expect(await indexed()).toMatchObject([
        { path: imported, managed: false, infoHash: INFO_HASH },
        { path: found, managed: true },
      ]);
    });

    it('answers only for a library folder', async () => {
      await expect(
        request(() =>
          libraryEntries.setLibraryEntriesManaged(root, ['tv'], true),
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('the entries of a library folder', () => {
    const SHOW = 'Test Show (2020) [tmdbid-100]';
    const entries = () =>
      request(() => libraryEntries.getLibraryEntries(folder));

    it('lists everything in the folder, a directory before what is in it', async () => {
      write(`tv/${SHOW}/Season 1/Test Show - S01E02.mkv`);
      const imported = await importEpisode(
        write('downloads/S01E01.mkv', 'episode one'),
        [1],
      );
      write(`tv/${SHOW}/Season 1/Test Show - S01E02.en.srt`, 'subtitles');
      write(`tv/${SHOW}/.hidden`, '');
      write('tv/Unknown/notes.txt', 'notes');
      await scanSeries();
      const [managed, found] = await indexed();

      expect(await entries()).toEqual([
        { path: SHOW, isDirectory: true, size: 0 },
        { path: `${SHOW}/.hidden`, isDirectory: false, size: 0 },
        { path: `${SHOW}/Season 1`, isDirectory: true, size: 0 },
        {
          path: `${SHOW}/Season 1/${path.basename(imported)}`,
          isDirectory: false,
          size: 11,
          mediaFileId: managed.id,
          managed: true,
        },
        {
          path: `${SHOW}/Season 1/Test Show - S01E02.en.srt`,
          isDirectory: false,
          size: 9,
        },
        {
          path: `${SHOW}/Season 1/Test Show - S01E02.mkv`,
          isDirectory: false,
          size: 5,
          mediaFileId: found.id,
          managed: false,
        },
        { path: 'Unknown', isDirectory: true, size: 0 },
        { path: 'Unknown/notes.txt', isDirectory: false, size: 5 },
      ]);
    });

    it('lists a link without following it', async () => {
      write('elsewhere/secret.txt', 'secret');
      symlinkSync(path.join(root, 'elsewhere'), path.join(folder, 'link'));
      symlinkSync(path.join(root, 'nowhere'), path.join(folder, 'broken'));

      expect(await entries()).toEqual([
        {
          path: 'broken',
          isDirectory: false,
          size: 0,
          error: 'ENOENT: no such file or directory',
        },
        { path: 'link', isDirectory: false, size: 0 },
      ]);
    });

    it('lists a directory that it cannot read and goes on', async () => {
      write('tv/Locked/secret.mkv');
      write('tv/Open/notes.txt');
      const locked = path.join(folder, 'Locked');
      chmodSync(locked, 0o000);

      try {
        expect(await entries()).toEqual([
          {
            path: 'Locked',
            isDirectory: true,
            size: 0,
            error: 'EACCES: permission denied',
          },
          { path: 'Open', isDirectory: true, size: 0 },
          { path: 'Open/notes.txt', isDirectory: false, size: 5 },
        ]);
      } finally {
        chmodSync(locked, 0o755);
      }
    });

    it('answers only for a library folder', async () => {
      await expect(
        request(() => libraryEntries.getLibraryEntries(root)),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
