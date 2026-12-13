import { RequestContext } from '@mikro-orm/core';
import { MikroORM } from '@mikro-orm/sqlite';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import * as path from 'node:path';
import parseTorrent from 'parse-torrent';
import { FakeEngine, magnetFiles } from '../../test/fake-engine.js';
import { assertInvariants } from '../../test/invariants.js';
import { movieView, seriesView } from '../../test/title-view.js';
import { createTorrent } from '../../test/torrent-fixture.js';
import { MediaType } from '../common/common.dto.js';
import { parseTorrentSource } from '../common/torrent-source.utils.js';
import { DownloadsService } from '../downloads/downloads.service.js';
import { TorrentItem } from '../downloads/torrent-item.entity.js';
import { TorrentRuntime } from '../downloads/torrent-runtime.js';
import { EventsService } from '../events/events.service.js';
import { IndexersService, Release } from '../indexers/indexers.service.js';
import { QualityProfilesService } from '../indexers/quality-profiles.service.js';
import { Job, JobStatus } from '../jobs/job.entity.js';
import { JobsService } from '../jobs/jobs.service.js';
import { DeletionService } from '../library/deletion.service.js';
import { ImportService } from '../library/import.service.js';
import { CleanupSchedule } from '../library/library.dto.js';
import { LibraryEntriesService } from '../library/library-entries.service.js';
import { LibraryService } from '../library/library.service.js';
import { MediaFile } from '../library/media-file.entity.js';
import { PlaybackService } from '../library/playback.service.js';
import { ScanService } from '../library/scan.service.js';
import { MetadataService } from '../metadata/metadata.service.js';
import { TmdbService } from '../metadata/tmdb/tmdb.service.js';
import mikroOrmConfig from '../mikro-orm.config.js';
import { ServerLogService } from '../server-log/server-log.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { User } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';
import { FulfilmentService } from './fulfilment.service.js';
import { RequestBinding } from './request-binding.entity.js';
import { RequestSourcesService } from './request-sources.service.js';
import { MediaRequest } from './request.entity.js';
import { PlayState } from '../user-data/play-state.entity.js';
import { PlayStatesService } from '../user-data/play-states.service.js';
import { TitleState } from '../user-data/title-state.entity.js';
import { TitleStateService } from '../user-data/title-state.service.js';
import { RequestsService } from './requests.service.js';
import { StatusService } from './status.service.js';
import { StorageService } from './storage.service.js';

// The downloads directory is read from the environment when the app is imported
const dirs = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  const root = mkdtempSync(join(tmpdir(), 'reiverr-hub-'));
  process.env.DOWNLOADS_DIR = join(root, 'downloads');

  return {
    root,
    downloads: join(root, 'downloads'),
    library: join(root, 'tv'),
    movies: join(root, 'movies'),
  };
});

const TMDB_ID = '100';
const MOVIE_ID = '200';
const PACK_MAGNET =
  'magnet:?xt=urn:btih:1111111111111111111111111111111111111111';
const OTHER_PACK_MAGNET =
  'magnet:?xt=urn:btih:2222222222222222222222222222222222222222';
const EPISODE_TORRENT = createTorrent('Test.Show.S01E01.1080p.WEB-GRP', [
  { name: 'release-group-1080p.mkv', data: Buffer.alloc(50, 'a') },
  { name: 'readme.txt', data: Buffer.alloc(1, 'b') },
]);
// The movie is the largest video that is not a sample
const MOVIE_TORRENT = createTorrent('Test.Movie.2021.1080p.WEB-GRP', [
  { name: 'Test.Movie.2021.1080p.WEB-GRP.mkv', data: Buffer.alloc(60, 'm') },
  { name: 'sample.mkv', data: Buffer.alloc(5, 's') },
]);
const PACK = parseTorrent(PACK_MAGNET).infoHash;
const OTHER_PACK = parseTorrent(OTHER_PACK_MAGNET).infoHash;
const EPISODE = parseTorrent(EPISODE_TORRENT).infoHash;
const MOVIE = parseTorrent(MOVIE_TORRENT).infoHash;
const version = (hash: string) => hash.slice(0, 8);

magnetFiles[PACK] = [
  { path: 'Test.Show.S01/Test.Show.S01E01.1080p.mkv', length: 100 },
  { path: 'Test.Show.S01/Test.Show.S01E02.1080p.mkv', length: 100 },
];
magnetFiles[OTHER_PACK] = [
  { path: 'Test.Show.S01.720p/Test.Show.S01E01.720p.mkv', length: 50 },
  { path: 'Test.Show.S01.720p/Test.Show.S01E02.720p.mkv', length: 50 },
];

const releases: Record<string, Release> = {
  pack: {
    id: 'pack',
    guid: 'pack',
    indexer: 'test',
    indexerIds: ['test'],
    title: 'Test.Show.S01.1080p.WEB-GRP',
    size: 200,
    seeders: 1,
    peers: 1,
    infoHash: PACK,
    magnetUrl: PACK_MAGNET,
    seasons: [1],
    episodes: [],
    isNamedAfterTitle: true,
  },
  otherPack: {
    id: 'otherPack',
    guid: 'otherPack',
    indexer: 'test',
    indexerIds: ['test'],
    title: 'Test.Show.S01.720p.WEB-GRP',
    size: 100,
    seeders: 1,
    peers: 1,
    infoHash: OTHER_PACK,
    magnetUrl: OTHER_PACK_MAGNET,
    seasons: [1],
    episodes: [],
    isNamedAfterTitle: true,
  },
  episode: {
    id: 'episode',
    guid: 'episode',
    indexer: 'test',
    indexerIds: ['test'],
    title: 'Test.Show.S01E01.1080p.WEB-GRP',
    size: 50,
    seeders: 1,
    peers: 1,
    downloadUrl: 'http://indexer/dl/episode',
    seasons: [1],
    episodes: [1],
    isNamedAfterTitle: true,
  },
  movie: {
    id: 'movie',
    guid: 'movie',
    indexer: 'test',
    indexerIds: ['test'],
    title: 'Test.Movie.2021.1080p.WEB-GRP',
    size: 60,
    seeders: 1,
    peers: 1,
    downloadUrl: 'http://indexer/dl/movie',
    seasons: [],
    episodes: [],
    isNamedAfterTitle: true,
  },
};
const torrentFiles: Record<string, Buffer> = {
  episode: EPISODE_TORRENT,
  movie: MOVIE_TORRENT,
};

/** Requests with downloads and the library under it, on an in-memory database, with the fake engine and a temporary library folder */
async function createHub() {
  const orm = await MikroORM.init({ ...mikroOrmConfig, dbName: ':memory:' });
  await orm.migrator.up();
  rmSync(dirs.root, { recursive: true, force: true });
  mkdirSync(dirs.library, { recursive: true });
  mkdirSync(dirs.movies, { recursive: true });

  const request = <T>(run: () => Promise<T>) =>
    RequestContext.create(orm.em, run);

  const events = new EventsService();
  const jobs = new JobsService(orm.em, events);
  const settings = new SettingsService(orm.em);
  const serverLog = new ServerLogService(orm.em, settings);
  const metadata = {
    getSeriesByTmdbId: async (tmdbId: string) =>
      tmdbId === TMDB_ID
        ? {
            tmdbSeries: {
              name: 'Test Show',
              first_air_date: '2020-01-01',
              seasons: [
                {
                  season_number: 1,
                  episodes: [1, 2, 3].map((episode_number) => ({
                    episode_number,
                  })),
                },
              ],
            },
          }
        : undefined,
    getMovieByTmdbId: async (tmdbId: string) =>
      tmdbId === MOVIE_ID
        ? { tmdbMovie: { title: 'Test Movie', release_date: '2021-05-05' } }
        : undefined,
    // The three episodes of the document above
    getEpisodeCounts: async (_em: unknown, tmdbId: string) =>
      tmdbId === TMDB_ID ? new Map([[1, 3]]) : new Map(),
  };
  const tmdb = {
    searchTitles: async () => [],
    findByExternalId: async () => undefined,
  };
  const indexers = {
    getRelease: (id: string) => releases[id],
    resolveRelease: async ({
      id,
      title,
      indexer,
      size,
      magnetUrl,
    }: Release) => {
      const torrent = parseTorrentSource(magnetUrl ?? torrentFiles[id] ?? '');
      const { infoHash, torrentFile } = torrent;

      return {
        infoHash,
        title,
        indexer,
        size,
        magnetUrl: torrent.magnetUrl,
        torrentFile,
      };
    },
  };

  const playStates = new PlayStatesService(
    orm.em.getRepository(PlayState),
    orm.em,
    jobs,
    new TitleStateService(
      orm.em.getRepository(TitleState),
      orm.em,
      metadata as unknown as MetadataService,
    ),
  );
  const requests = new RequestsService(
    orm.em,
    metadata as unknown as MetadataService,
    indexers as unknown as QualityProfilesService,
    playStates,
    jobs,
    events,
  );
  const requestSources = new RequestSourcesService(
    orm.em,
    metadata as unknown as MetadataService,
    indexers as unknown as IndexersService,
    indexers as unknown as QualityProfilesService,
    requests,
  );
  const users = new UsersService(
    orm.em.getRepository(User),
    orm.em,
    jobs,
    events,
  );
  const engine = new FakeEngine();
  const runtime = new TorrentRuntime(orm.em, jobs, engine);
  const downloads = new DownloadsService(
    orm.em,
    settings,
    serverLog,
    jobs,
    runtime,
    events,
  );
  const libraryService = new LibraryService(
    orm.em,
    settings,
    metadata as unknown as MetadataService,
    jobs,
    events,
  );
  const scan = new ScanService(
    orm.em,
    libraryService,
    tmdb as unknown as TmdbService,
    jobs,
    serverLog,
  );
  const playback = new PlaybackService(libraryService, scan);
  const importService = new ImportService(orm.em, libraryService);
  const deletion = new DeletionService(
    orm.em,
    jobs,
    libraryService,
    new LibraryEntriesService(libraryService),
    serverLog,
  );
  const storage = new StorageService(orm.em, users, libraryService);
  const fulfilment = new FulfilmentService(
    orm.em,
    jobs,
    requests,
    downloads,
    libraryService,
    importService,
    deletion,
    metadata as unknown as MetadataService,
    storage,
    events,
  );
  const status = new StatusService(orm.em, requests);
  for (const service of [scan, downloads, deletion, fulfilment]) {
    service.onModuleInit();
  }
  await request(() => settings.saveValue('downloads', { seedRatio: 0 }));
  await request(() =>
    libraryService.updateSettings({
      movieFolders: { [dirs.movies]: { primary: true } },
      seriesFolders: { [dirs.library]: { primary: true } },
      cleanup: CleanupSchedule.Daily,
      maxDiskUsagePercent: null,
    }),
  );
  const user = new User();
  user.name = 'user';
  user.passwordHash = '';
  await orm.em.fork().insert(user);
  const other = new User();
  other.name = 'other';
  other.passwordHash = '';
  await orm.em.fork().insert(other);

  return {
    orm,
    request,
    events,
    jobs,
    engine,
    runtime,
    libraryService,
    scan,
    playback,
    requests,
    requestSources,
    downloads,
    deletion,
    fulfilment,
    status,
    storage,
    users,
    userId: user.id,
    otherId: other.id,
  };
}

describe('FulfilmentService', () => {
  let hub: Awaited<ReturnType<typeof createHub>>;
  let orm: MikroORM;
  let userId: string;

  const settle = () => hub.jobs.drain();
  const request = <T>(run: () => Promise<T>) => hub.request(run);

  const setRequested = (
    episodes: number[],
    requested = true,
    { user = userId } = {},
  ) =>
    request(() =>
      hub.requests.setEpisodeRequests({
        userId: user,
        tmdbId: TMDB_ID,
        episodes: episodes.map((episode) => ({ season: 1, episode })),
        requested,
      }),
    );
  const select = (episode: number, releaseId: string, user = userId) =>
    request(() =>
      hub.requestSources.selectRelease(
        {
          userId: user,
          mediaType: MediaType.Series,
          tmdbId: TMDB_ID,
          season: 1,
          episode,
        },
        releaseId,
      ),
    );
  const selectFile = (episode: number, mediaFileId: string, user = userId) =>
    request(() =>
      hub.requestSources.selectFile(
        {
          userId: user,
          mediaType: MediaType.Series,
          tmdbId: TMDB_ID,
          season: 1,
          episode,
        },
        mediaFileId,
      ),
    );
  const movieTarget = (user = userId) => ({
    userId: user,
    mediaType: MediaType.Movie,
    tmdbId: MOVIE_ID,
    season: 0,
    episode: 0,
  });
  const requestMovie = (user = userId) =>
    request(() => hub.requests.createMovieRequest(user, MOVIE_ID));
  const movieRequests = (user = userId) =>
    request(() => hub.status.describeMovieRequests(user, MOVIE_ID));
  /** The movie as its page reads it */
  const movieStatus = async (user = userId) =>
    movieView(
      await movieRequests(user),
      await request(() =>
        hub.playback.describeTitleFiles(MediaType.Movie, MOVIE_ID),
      ),
      await hub.downloads.describeTitleTorrents({
        mediaType: MediaType.Movie,
        tmdbId: MOVIE_ID,
      }),
    );
  const movieFiles = () =>
    existsSync(dirs.movies)
      ? (readdirSync(dirs.movies, { recursive: true }) as string[])
          .filter((file) => file.endsWith('.mkv'))
          .sort()
      : [];
  const movieFile = (hash: string) =>
    `Test Movie (2021) [tmdbid-200]/Test Movie (2021) - ${version(hash)}.mkv`;

  /** The requests of a user, with what their bindings say */
  const bindings = async (user = userId) => {
    const em = orm.em.fork();
    const rows = await em.find(
      MediaRequest,
      { userId: user },
      { orderBy: { episode: 'asc' } },
    );
    const all = await em.find(RequestBinding, {});
    const torrentItems = await em.find(TorrentItem, {});
    const files = await em.find(MediaFile, {});

    return rows.map((row) => {
      const binding = all.find((b) => b.requestId === row.id);
      const torrentItem = binding?.torrentItemId
        ? torrentItems.find((i) => i.id === binding.torrentItemId)
        : undefined;
      const file = binding?.mediaFileId
        ? files.find((f) => f.id === binding.mediaFileId)
        : undefined;

      return [
        row.episode,
        torrentItem
          ? `torrentItem:${torrentItem.torrentHash.slice(0, 4)}`
          : null,
        binding?.mediaFileId
          ? file
            ? `file:${file.infoHash?.slice(0, 4) ?? 'external'}`
            : 'file:gone'
          : null,
        binding?.errorMessage ?? null,
      ];
    });
  };
  const seriesRequests = (user = userId) =>
    request(() => hub.status.describeSeriesRequests(user, TMDB_ID));
  const seriesFiles = () =>
    request(() => hub.playback.describeTitleFiles(MediaType.Series, TMDB_ID));
  /** The episodes as the page of the series reads them */
  const seriesStatus = async (user = userId) =>
    seriesView(
      await seriesRequests(user),
      await seriesFiles(),
      await hub.downloads.describeTitleTorrents({
        mediaType: MediaType.Series,
        tmdbId: TMDB_ID,
      }),
    );
  const statuses = async (user = userId) =>
    (await seriesStatus(user)).episodes.map((e) => [
      e.episode,
      e.status ?? null,
      e.onDisk,
    ]);
  const libraryFiles = () =>
    existsSync(dirs.library)
      ? (readdirSync(dirs.library, { recursive: true }) as string[])
          .filter((file) => file.endsWith('.mkv'))
          .sort()
      : [];
  const episodeFile = (episode: number, hash: string) =>
    `Test Show (2020) [tmdbid-100]/Season 1/Test Show - S01E0${episode} - ${version(hash)}.mkv`;
  const torrentItems = () =>
    orm.em.fork().find(TorrentItem, {}, { orderBy: { episode: 'asc' } });
  const queued = (type: string) =>
    orm.em.fork().find(Job, { type, status: JobStatus.Queued });
  const setQuota = (quotaBytes: number | null, user = userId) =>
    orm.em.fork().nativeUpdate(User, { id: user }, { quotaBytes });
  const usage = async (user = userId) => {
    const { heldBytes, pendingBytes } = await hub.storage.describeUser(user);
    return { heldBytes, pendingBytes };
  };

  beforeEach(async () => {
    hub = await createHub();
    ({ orm, userId } = hub);
  });

  afterEach(async () => {
    // Whatever a case did, the rows of the three modules agree once the
    // jobs have run
    await settle();
    await assertInvariants(orm.em.fork());

    await orm.close();
    rmSync(dirs.root, { recursive: true, force: true });
  });

  it('describes the bindings of the requests of a user and the files of the title', async () => {
    const document = async () => ({
      fulfilments: (await seriesRequests()).fulfilments,
      files: await seriesFiles(),
    });
    const requestIdOf = async (episode: number) =>
      (
        await orm.em
          .fork()
          .findOne(MediaRequest, { userId, tmdbId: TMDB_ID, episode })
      ).id;

    // Not active: the requests say why, the fulfilment has nothing to say
    await setRequested([1]);
    expect(await document()).toEqual({ fulfilments: [], files: [] });

    // Active and nothing bound yet: the reconcile is queued
    await select(0, 'pack');
    const requestId = await requestIdOf(1);
    expect((await document()).fulfilments).toEqual([
      { requestId, status: 'pending' },
    ]);

    await settle();
    expect((await document()).fulfilments).toEqual([
      { requestId, status: 'downloading' },
    ]);

    hub.engine.running(PACK).download(0);
    await settle();
    const fulfilled = await document();
    expect(fulfilled.fulfilments).toEqual([
      { requestId, status: 'fulfilled', mediaFileId: fulfilled.files[0].id },
    ]);
    expect(fulfilled.files).toMatchObject([
      { season: 1, episodes: [1], infoHash: PACK, managed: true },
    ]);
    expect(fulfilled.files[0].cleanupAt).toBeUndefined();

    // Nothing holds the file any more, so the next cleanup deletes it
    await setRequested([1], false);
    await settle();
    const unrequested = await document();
    expect(unrequested.fulfilments).toEqual([]);
    expect(unrequested.files[0].cleanupAt).toEqual(expect.any(Date));
  });

  it('tells the users of the requests when how they are fulfilled changes, and everyone when a file comes to be held', async () => {
    const title = { mediaType: MediaType.Series, tmdbId: TMDB_ID };
    const told = (user: string) => ({
      type: 'requests',
      userId: user,
      data: title,
    });
    const emit = vi.spyOn(hub.events, 'emit');
    for (const user of [userId, hub.otherId]) {
      await setRequested([1], true, { user });
      await select(0, 'pack', user);
    }

    // The reconciles bind the requests to the torrent item they share
    emit.mockClear();
    await settle();
    expect(emit).toHaveBeenCalledWith(told(userId));
    expect(emit).toHaveBeenCalledWith(told(hub.otherId));
    expect(emit).not.toHaveBeenCalledWith({ type: 'library', data: title });

    // The import gives both the file, which is in the index and held now
    emit.mockClear();
    hub.engine.running(PACK).download(0);
    await settle();
    expect(emit).toHaveBeenCalledWith(told(userId));
    expect(emit).toHaveBeenCalledWith(told(hub.otherId));
    expect(emit).toHaveBeenCalledWith({ type: 'library', data: title });
  });

  it('says on the binding what holds a request back, and takes it back when there is room', async () => {
    const fulfilments = async () => (await seriesRequests()).fulfilments;
    const row = async () => {
      const [binding] = await orm.em.fork().find(RequestBinding, {});

      return binding;
    };

    await setQuota(1);
    await setRequested([1]);
    await select(0, 'pack');
    await settle();
    const { requestId, updatedAt } = await row();
    expect(await fulfilments()).toEqual([
      {
        requestId,
        status: 'failed',
        error: 'over-quota',
        errorMessage: 'Over quota',
      },
    ]);

    // Looking at it again with nothing changed writes nothing
    await hub.fulfilment.sweep();
    await settle();
    expect((await row()).updatedAt).toEqual(updatedAt);

    await setQuota(null);
    await hub.fulfilment.sweep();
    await settle();
    expect(await fulfilments()).toEqual([{ requestId, status: 'downloading' }]);
    expect(await row()).toMatchObject({ error: null, errorMessage: null });
  });

  it('tries a reconcile that failed again, which the sweep would not for a request that is bound', async () => {
    await setRequested([1]);
    await select(0, 'pack');
    await settle();
    expect(await bindings()).toEqual([[1, 'torrentItem:1111', null, null]]);

    vi.spyOn(hub.downloads, 'requestTorrentItem').mockRejectedValueOnce(
      new Error('no'),
    );
    await select(1, 'episode');
    await settle();
    expect(await bindings()).toEqual([[1, 'torrentItem:1111', null, null]]);
    expect(await queued('requests.reconcileBinding')).toMatchObject([
      { error: 'no', attempts: 1 },
    ]);

    await hub.jobs.runNow(orm.em.fork(), 'requests.reconcileBinding');
    await settle();
    expect(await bindings()).toEqual([
      [1, `torrentItem:${EPISODE.slice(0, 4)}`, null, null],
    ]);
    expect(await queued('requests.reconcileBinding')).toEqual([]);
  });

  it('has downloads get the files of active requests and imports them as they complete', async () => {
    await setRequested([1, 2]);
    await select(0, 'pack');
    await settle();

    const pack = hub.engine.running(PACK);
    expect(pack.wanted).toEqual([0, 1]);
    expect(await bindings()).toEqual([
      [1, 'torrentItem:1111', null, null],
      [2, 'torrentItem:1111', null, null],
    ]);
    expect(await statuses()).toEqual([
      [1, 'downloading', false],
      [2, 'downloading', false],
    ]);

    pack.download(0);
    await settle();

    expect(libraryFiles()).toEqual([episodeFile(1, PACK)]);
    expect(await bindings()).toEqual([
      [1, null, 'file:1111', null],
      [2, 'torrentItem:1111', null, null],
    ]);
    expect(
      (await torrentItems()).map((i) => [
        i.episode,
        !!i.completedAt,
        !!i.releasedAt,
      ]),
    ).toEqual([
      [1, true, true],
      [2, false, false],
    ]);
    expect(await statuses()).toEqual([
      [1, 'fulfilled', true],
      [2, 'downloading', false],
    ]);
    expect(pack.wanted).toEqual([1]);
    // The file is held
    expect(await hub.fulfilment.countByMediaFile()).toEqual(
      new Map([[(await orm.em.fork().find(MediaFile, {}))[0].id, 1]]),
    );
  });

  it('gives a request the version the library has, and shares a torrent item between users', async () => {
    await setRequested([1, 2]);
    await select(0, 'pack');
    await settle();
    hub.engine.running(PACK).download(0);
    await settle();

    // The other user wants the same episodes from the same torrent
    await select(0, 'pack', hub.otherId);
    await setRequested([1, 2], true, { user: hub.otherId });
    await settle();

    expect(await bindings(hub.otherId)).toEqual([
      [1, null, 'file:1111', null],
      [2, 'torrentItem:1111', null, null],
    ]);
    expect(await torrentItems()).toHaveLength(2);
    expect(await hub.fulfilment.countByMediaFile()).toEqual(
      new Map([[(await orm.em.fork().find(MediaFile, {}))[0].id, 2]]),
    );

    // The file is imported once and given to both
    hub.engine.running(PACK).download(1);
    await settle();
    expect(libraryFiles()).toEqual([
      episodeFile(1, PACK),
      episodeFile(2, PACK),
    ]);
    expect(await bindings()).toEqual([
      [1, null, 'file:1111', null],
      [2, null, 'file:1111', null],
    ]);
    expect(await bindings(hub.otherId)).toEqual(await bindings());
    expect(hub.engine.running(PACK)).toBeUndefined();
    expect(existsSync(path.join(dirs.downloads, PACK))).toBe(false);

    // One user letting go changes nothing for the other
    await setRequested([1], false);
    await settle();
    expect(await bindings()).toEqual([[2, null, 'file:1111', null]]);
    expect(await bindings(hub.otherId)).toHaveLength(2);
    expect(await orm.em.fork().count(RequestBinding, {})).toBe(3);
  });

  it('replaces the file of an episode when another torrent is picked for its season or for the episode', async () => {
    await setRequested([1, 2]);
    await select(0, 'pack');
    await settle();
    hub.engine.running(PACK).download(0);
    await settle();
    expect(await bindings()).toEqual([
      [1, null, 'file:1111', null],
      [2, 'torrentItem:1111', null, null],
    ]);

    // Another torrent for the season replaces the file on disk as well,
    // which stays until a cleanup
    await select(0, 'otherPack');
    await settle();
    expect(await bindings()).toEqual([
      [1, 'torrentItem:2222', null, null],
      [2, 'torrentItem:2222', null, null],
    ]);
    expect(hub.engine.running(PACK)).toBeUndefined();
    expect(hub.engine.running(OTHER_PACK).wanted).toEqual([0, 1]);
    expect(await hub.fulfilment.countByMediaFile()).toEqual(new Map());
    expect(libraryFiles()).toEqual([episodeFile(1, PACK)]);
    expect(
      (await torrentItems())
        .map((i) => [i.torrentHash.slice(0, 4), i.episode, !!i.releasedAt])
        .sort(),
    ).toEqual([
      [PACK.slice(0, 4), 1, true],
      [PACK.slice(0, 4), 2, true],
      [OTHER_PACK.slice(0, 4), 1, false],
      [OTHER_PACK.slice(0, 4), 2, false],
    ]);

    // A torrent for the episode itself wins over the torrent of its season
    await select(1, 'episode');
    await settle();
    expect(await bindings()).toEqual([
      [1, 'torrentItem:' + EPISODE.slice(0, 4), null, null],
      [2, 'torrentItem:2222', null, null],
    ]);
    expect(hub.engine.running(OTHER_PACK).wanted).toEqual([1]);
    hub.engine.running(EPISODE).download(0);
    await settle();
    expect(libraryFiles()).toEqual(
      [episodeFile(1, EPISODE), episodeFile(1, PACK)].sort(),
    );
    expect(await statuses()).toEqual([
      [1, 'fulfilled', true],
      [2, 'downloading', false],
    ]);

    // And keeps its file whatever is picked for the season afterwards
    await select(0, 'pack');
    await settle();
    expect(await bindings()).toEqual([
      [1, null, 'file:' + EPISODE.slice(0, 4), null],
      [2, 'torrentItem:1111', null, null],
    ]);
  });

  it('lets go of what a request waits for when it is not active or gone, and keeps what it has', async () => {
    await setRequested([1, 2]);
    await select(0, 'pack');
    await settle();
    const pack = hub.engine.running(PACK);
    pack.download(0);
    await settle();

    // Unrequested: the torrent item goes, the torrent stops and its data goes
    await setRequested([2], false);
    await settle();
    expect(await bindings()).toEqual([[1, null, 'file:1111', null]]);
    expect(pack.destroyed).toBe(true);
    expect(existsSync(path.join(dirs.downloads, PACK))).toBe(false);
    expect(await orm.em.fork().count(RequestBinding, {})).toBe(1);

    // Without a source the request is not active, but keeps its file
    await request(() =>
      hub.requestSources.clearSelection({
        userId,
        mediaType: MediaType.Series,
        tmdbId: TMDB_ID,
        season: 1,
        episode: 0,
      }),
    );
    await settle();
    expect(await bindings()).toEqual([[1, null, 'file:1111', null]]);
    expect(await statuses()).toEqual([[1, 'fulfilled', true]]);

    // Deleted: the binding goes, and nothing holds the file
    await setRequested([1], false);
    await settle();
    expect(await orm.em.fork().count(RequestBinding, {})).toBe(0);
    expect(await hub.fulfilment.countByMediaFile()).toEqual(new Map());
    expect(libraryFiles()).toEqual([episodeFile(1, PACK)]);
  });

  it('downloads a file again when the library forgets it', async () => {
    await setRequested([1]);
    await select(0, 'pack');
    await settle();
    hub.engine.running(PACK).download(0);
    await settle();
    expect(await bindings()).toEqual([[1, null, 'file:1111', null]]);

    rmSync(path.join(dirs.library, episodeFile(1, PACK)));
    await request(() => hub.scan.scanTitle(MediaType.Series, TMDB_ID));
    await settle();

    expect(await bindings()).toEqual([[1, 'torrentItem:1111', null, null]]);
    expect(hub.engine.running(PACK).wanted).toEqual([0]);
    hub.engine.running(PACK).download(0);
    await settle();
    expect(await bindings()).toEqual([[1, null, 'file:1111', null]]);
    expect(libraryFiles()).toEqual([episodeFile(1, PACK)]);
  });

  it('gives a request the file its user picked, once it is in the library', async () => {
    await setRequested([3]);
    await selectFile(3, 'not-a-file');
    await settle();

    expect(await bindings()).toEqual([
      [3, null, null, 'The file is not in the library'],
    ]);
    expect(await statuses()).toEqual([[3, 'failed', false]]);

    const external = path.join(
      dirs.library,
      'Test Show (2020) [tmdbid-100]/Season 1/Test Show - S01E03.mkv',
    );
    mkdirSync(path.dirname(external), { recursive: true });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(external, 'external');
    await request(() => hub.scan.scanTitle(MediaType.Series, TMDB_ID));
    const file = await orm.em.fork().findOne(MediaFile, { path: external });

    await selectFile(3, file.id);
    await settle();
    expect(await bindings()).toEqual([[3, null, 'file:external', null]]);
    expect(await statuses()).toEqual([[3, 'fulfilled', true]]);

    // A file of another episode is refused
    await selectFile(2, file.id);
    await setRequested([2]);
    await settle();
    expect(await bindings()).toContainEqual([
      2,
      null,
      null,
      'The file is not of this episode',
    ]);
  });

  it('keeps an import that failed on the request and retries it with the torrent', async () => {
    await setRequested([1]);
    await select(0, 'pack');
    await settle();
    const pack = hub.engine.running(PACK);

    // The library folder is gone while the file completes
    renameSync(dirs.library, path.join(dirs.root, 'disk'));
    pack.download(0);
    await settle();

    expect(await bindings()).toEqual([
      [1, 'torrentItem:1111', null, expect.stringMatching(/^Import failed: /)],
    ]);
    expect(await statuses()).toEqual([[1, 'failed', false]]);
    // The data stays for the import
    expect(existsSync(path.join(dirs.downloads, PACK))).toBe(true);

    renameSync(path.join(dirs.root, 'disk'), dirs.library);
    await orm.em.fork().nativeDelete(Job, {});
    await request(() =>
      orm.em.transactional((tx) =>
        hub.jobs.enqueue(tx, 'downloads.reconcileTorrent', { infoHash: PACK }),
      ),
    );
    await settle();

    expect(await bindings()).toEqual([[1, null, 'file:1111', null]]);
    expect(existsSync(path.join(dirs.downloads, PACK))).toBe(false);
  });

  it('sweeps the active requests that are bound to nothing and the bindings of requests that are gone', async () => {
    await setRequested([1, 2]);
    await select(0, 'pack');
    // Without a source: not active, so the sweep has nothing to look at
    await setRequested([1], true, { user: hub.otherId });
    await orm.em.fork().nativeDelete(Job, {});
    const em = orm.em.fork();
    const [first, second] = await em.find(
      MediaRequest,
      { userId },
      { orderBy: { episode: 'asc' } },
    );
    await em.insert(RequestBinding, {
      requestId: 'gone',
      torrentItemId: 'torrent-item',
      updatedAt: new Date(),
    });
    await em.insert(MediaFile, {
      id: 'some-file',
      path: path.join(dirs.library, 'some-file.mkv'),
      mediaType: MediaType.Series,
      tmdbId: TMDB_ID,
      season: 1,
      episode: 2,
      lastEpisode: 2,
      size: 1,
      modifiedAt: new Date(),
      managed: false,
      createdAt: new Date(),
    });
    await em.insert(RequestBinding, {
      requestId: second.id,
      mediaFileId: 'some-file',
      updatedAt: new Date(),
    });

    await hub.fulfilment.sweep();

    expect(
      (await queued('requests.reconcileBinding'))
        .map((job) => job.payload.requestId)
        .sort(),
    ).toEqual([first.id, 'gone'].sort());
    await settle();
    expect(
      await orm.em.fork().count(RequestBinding, { requestId: 'gone' }),
    ).toBe(0);
  });

  it('says of every file whether it is held when it sweeps, whatever the library was told before', async () => {
    await setRequested([1]);
    await select(0, 'pack');
    await settle();
    hub.engine.running(PACK).download(0);
    await settle();
    const em = orm.em.fork();
    const [held] = await em.find(MediaFile, {});
    expect(held.unheldSince).toBeNull();

    // The library has it the wrong way round for both files
    await em.nativeUpdate(
      MediaFile,
      { id: held.id },
      { unheldSince: new Date() },
    );
    await em.insert(MediaFile, {
      id: 'stray',
      path: path.join(dirs.library, 'stray.mkv'),
      mediaType: MediaType.Series,
      tmdbId: TMDB_ID,
      season: 1,
      episode: 2,
      lastEpisode: 2,
      size: 1,
      modifiedAt: new Date(),
      managed: true,
      createdAt: new Date(),
    });

    await hub.fulfilment.sweep();

    const files = await orm.em
      .fork()
      .find(MediaFile, {}, { orderBy: { episode: 'asc' } });
    expect(files.map((file) => [file.id, !file.unheldSince])).toEqual([
      [held.id, true],
      ['stray', false],
    ]);
  });

  it('lets go of what the requests of a deleted user had', async () => {
    await setRequested([1, 2]);
    await select(0, 'pack');
    await settle();
    const pack = hub.engine.running(PACK);
    pack.download(0);
    await settle();
    expect(await bindings()).toEqual([
      [1, null, 'file:1111', null],
      [2, 'torrentItem:1111', null, null],
    ]);

    await request(() => hub.users.remove(userId));
    await settle();

    expect(await orm.em.fork().count(MediaRequest, {})).toBe(0);
    expect(await orm.em.fork().count(RequestBinding, {})).toBe(0);
    // The download stops, and the file stays for the cleanup
    expect(pack.destroyed).toBe(true);
    expect(libraryFiles()).toEqual([episodeFile(1, PACK)]);
    const [file] = await orm.em.fork().find(MediaFile, {});
    expect(file.unheldSince).toEqual(expect.any(Date));
  });

  it('holds back a download that does not fit the quota of the user, and lets it through when room is made', async () => {
    // Each of the three episodes of the 200 byte season torrent is expected
    // to take 67; the second does not fit beside the first
    await setQuota(100);
    await setRequested([1, 2]);
    await select(0, 'pack');
    await settle();

    expect(await bindings()).toEqual([
      [1, 'torrentItem:1111', null, null],
      [2, null, null, 'Over quota'],
    ]);
    expect(await statuses()).toEqual([
      [1, 'downloading', false],
      [2, 'over-quota', false],
    ]);
    expect(await usage()).toEqual({ heldBytes: 0, pendingBytes: 67 });
    expect(hub.engine.running(PACK).wanted).toEqual([0]);

    // The file settles what the first request takes, which makes room
    hub.engine.running(PACK).download(0);
    await settle();
    expect(await bindings()).toEqual([
      [1, null, 'file:1111', null],
      [2, 'torrentItem:1111', null, null],
    ]);
    expect(await usage()).toEqual({ heldBytes: 7, pendingBytes: 67 });

    // A third does not fit; unrequesting the second makes room for it
    await setRequested([3]);
    await settle();
    expect(await statuses()).toEqual([
      [1, 'fulfilled', true],
      [2, 'downloading', false],
      [3, 'over-quota', false],
    ]);
    await setRequested([2], false);
    await settle();
    expect(await bindings()).toEqual([
      [1, null, 'file:1111', null],
      [3, 'torrentItem:1111', null, null],
    ]);
    expect(await usage()).toEqual({ heldBytes: 7, pendingBytes: 67 });

    // Nothing is taken back for being over a quota that is lowered
    await setQuota(1);
    await hub.fulfilment.sweep();
    await settle();
    expect(await bindings()).toEqual([
      [1, null, 'file:1111', null],
      [3, 'torrentItem:1111', null, null],
    ]);
  });

  it('gates a file in the library by its size, and a switch by what it adds', async () => {
    // Another user downloads the first episode, so the library has a version of it
    await select(0, 'pack', hub.otherId);
    await setRequested([1], true, { user: hub.otherId });
    await settle();
    hub.engine.running(PACK).download(0);
    await settle();
    const [file] = await orm.em.fork().find(MediaFile, {});

    // The version of 7 bytes does not fit a quota of 6, and fits one of 7
    await setQuota(6);
    await select(0, 'pack');
    await setRequested([1]);
    await settle();
    expect(await bindings()).toEqual([[1, null, null, 'Over quota']]);
    expect(await statuses()).toEqual([[1, 'over-quota', true]]);

    await setQuota(7);
    await hub.fulfilment.sweep();
    await settle();
    expect(await bindings()).toEqual([[1, null, 'file:1111', null]]);
    expect(await usage()).toEqual({ heldBytes: 7, pendingBytes: 0 });

    // A torrent picked for the episode replaces its file: the download of
    // 50 bytes does not fit against the 7 the file gives back, so the
    // request lets go of the file and holds nothing
    await select(1, 'episode');
    await settle();
    expect(await bindings()).toEqual([[1, null, null, 'Over quota']]);
    expect(await statuses()).toEqual([[1, 'over-quota', true]]);
    expect(await hub.fulfilment.countByMediaFile()).toEqual(
      new Map([[file.id, 1]]),
    );

    await setQuota(50);
    await hub.fulfilment.sweep();
    await settle();
    expect(await bindings()).toEqual([
      [1, `torrentItem:${EPISODE.slice(0, 4)}`, null, null],
    ]);
    expect(await usage()).toEqual({ heldBytes: 0, pendingBytes: 50 });
  });

  it('counts a file of two episodes once against the quota of a user whose requests both have it', async () => {
    const external = path.join(
      dirs.library,
      'Test Show (2020) [tmdbid-100]/Season 1/Test Show - S01E01E02.mkv',
    );
    mkdirSync(path.dirname(external), { recursive: true });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(external, 'external');
    await request(() => hub.scan.scanTitle(MediaType.Series, TMDB_ID));
    const file = await orm.em.fork().findOne(MediaFile, { path: external });

    // The file of 8 bytes fits a quota of 8 once, and takes nothing more
    // for the second episode
    await setQuota(8);
    await setRequested([1, 2]);
    await selectFile(1, file.id);
    await selectFile(2, file.id);
    await settle();
    expect(await bindings()).toEqual([
      [1, null, 'file:external', null],
      [2, null, 'file:external', null],
    ]);
    expect(await usage()).toEqual({ heldBytes: 8, pendingBytes: 0 });
  });

  it('holds back downloads while a disk is at the limit, and files in the library not', async () => {
    const setLimit = (maxDiskUsagePercent: number | null) =>
      request(() =>
        hub.libraryService.updateSettings({
          movieFolders: { [dirs.movies]: { primary: true } },
          seriesFolders: { [dirs.library]: { primary: true } },
          cleanup: CleanupSchedule.Daily,
          maxDiskUsagePercent,
        }),
      );
    // The library has a version of the first episode from the other user
    await select(0, 'pack', hub.otherId);
    await setRequested([1], true, { user: hub.otherId });
    await settle();
    hub.engine.running(PACK).download(0);
    await settle();

    await setLimit(0);
    await setRequested([1, 2]);
    await select(0, 'pack');
    await settle();
    expect(await bindings()).toEqual([
      [1, null, 'file:1111', null],
      [2, null, null, 'Disk full'],
    ]);
    expect(await statuses()).toEqual([
      [1, 'fulfilled', true],
      [2, 'disk-full', false],
    ]);

    // A new limit has the request looked at again
    await setLimit(100);
    await settle();
    expect(await bindings()).toEqual([
      [1, null, 'file:1111', null],
      [2, 'torrentItem:1111', null, null],
    ]);
  });

  it('downloads a movie from the torrent its user picked, imports it as a version, and cleans it up when nothing holds it', async () => {
    await requestMovie();
    await settle();
    expect(await movieStatus()).toMatchObject({
      requested: true,
      onDisk: false,
      status: 'no-source',
    });

    await request(() =>
      hub.requestSources.selectRelease(movieTarget(), 'movie'),
    );
    await settle();
    const torrent = hub.engine.running(MOVIE);
    expect(torrent.wanted).toEqual([0]);
    expect(
      (await torrentItems()).map((i) => [i.mediaType, i.tmdbId, i.season]),
    ).toEqual([[MediaType.Movie, MOVIE_ID, 0]]);
    expect(await movieStatus()).toMatchObject({
      status: 'downloading',
      infoHash: MOVIE,
      files: [],
    });
    expect(await movieRequests()).toMatchObject({
      source: {
        release: { infoHash: MOVIE, title: 'Test.Movie.2021.1080p.WEB-GRP' },
      },
    });
    // The whole release is expected for a movie
    expect(await usage()).toEqual({ heldBytes: 0, pendingBytes: 60 });

    torrent.download(0);
    await settle();
    expect(movieFiles()).toEqual([movieFile(MOVIE)]);
    expect(await movieStatus()).toMatchObject({
      status: 'fulfilled',
      onDisk: true,
      infoHash: MOVIE,
      files: [{ managed: true, infoHash: MOVIE, season: 0, episodes: [0] }],
    });
    // The file the fake engine writes settles what the request takes
    expect(await usage()).toEqual({ heldBytes: 7, pendingBytes: 0 });
    expect(hub.engine.running(MOVIE)).toBeUndefined();

    // Nothing holds the version of a movie that is not requested, so the cleanup deletes it
    await request(() => hub.requests.deleteMovieRequest(userId, MOVIE_ID));
    await settle();
    expect(await movieStatus()).toMatchObject({
      requested: false,
      onDisk: true,
      cleanupAt: expect.any(Date),
    });
    expect(
      (await request(() => hub.libraryService.findManagedFilesNotHeld())).map(
        (file) => path.relative(dirs.movies, file.path),
      ),
    ).toEqual([movieFile(MOVIE)]);
    await request(() => hub.deletion.cleanUpLibrary());
    await settle();
    expect(movieFiles()).toEqual([]);
  });

  it('gives a movie request the file its user picked, when it is of the movie', async () => {
    const external = path.join(
      dirs.movies,
      'Test Movie (2021)/Test.Movie.2021.mkv',
    );
    mkdirSync(path.dirname(external), { recursive: true });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(external, 'external');
    await request(() => hub.scan.scanTitle(MediaType.Movie, MOVIE_ID));
    const file = await orm.em.fork().findOne(MediaFile, { path: external });
    expect(file).toMatchObject({ mediaType: MediaType.Movie, season: 0 });

    await requestMovie();
    await request(() => hub.requestSources.selectFile(movieTarget(), file.id));
    await settle();
    expect(await movieStatus()).toMatchObject({
      status: 'fulfilled',
      onDisk: true,
      files: [{ id: file.id, managed: false }],
    });
    expect(await movieRequests()).toMatchObject({
      source: { mediaFileId: file.id },
    });
    expect(await usage()).toEqual({ heldBytes: 8, pendingBytes: 0 });

    // A file of an episode is refused for the movie
    await setRequested([1]);
    await select(0, 'pack');
    await settle();
    hub.engine.running(PACK).download(0);
    await settle();
    const [episode] = await orm.em
      .fork()
      .find(MediaFile, { mediaType: MediaType.Series });
    await request(() =>
      hub.requestSources.selectFile(movieTarget(), episode.id),
    );
    await settle();
    expect(await movieStatus()).toMatchObject({
      status: 'failed',
      error: 'The file is not of this movie',
    });
    expect((await movieRequests()).fulfilment).toMatchObject({
      status: 'failed',
      error: 'file-not-of-media',
      errorMessage: 'The file is not of this movie',
    });
  });
});
