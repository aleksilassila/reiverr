import { MikroORM } from '@mikro-orm/core';
import { MIKRO_ORM_MODULE_OPTIONS } from '@mikro-orm/nestjs';
import { EntityManager } from '@mikro-orm/sqlite';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import * as path from 'node:path';
import parseTorrent from 'parse-torrent';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module.js';
import { TORRENT_ENGINE } from '../src/downloads/torrent-engine.js';
import { TorrentItem } from '../src/downloads/torrent-item.entity.js';
import { TorrentRuntime } from '../src/downloads/torrent-runtime.js';
import { Torrent } from '../src/downloads/torrent.entity.js';
import { MediaType } from '../src/common/common.dto.js';
import { ReleaseDto, SearchSettingsDto } from '../src/indexers/indexers.dto.js';
import { QualityProfilesService } from '../src/indexers/quality-profiles.service.js';
import { TorrentWithItemsDto } from '../src/downloads/downloads.dto.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { DeletionService } from '../src/library/deletion.service.js';
import { MediaFile } from '../src/library/media-file.entity.js';
import { ScanService } from '../src/library/scan.service.js';
import {
  MovieMetadata,
  SeriesMetadata,
} from '../src/metadata/metadata.entity.js';
import mikroOrmConfig from '../src/mikro-orm.config.js';
import { MediaFileDto } from '../src/library/library.dto.js';
import { RequestBinding } from '../src/requests/request-binding.entity.js';
import { QualityProfileRelease } from '../src/requests/quality-profile-release.entity.js';
import { ReleaseSelectionService } from '../src/requests/release-selection.service.js';
import { MediaRequest } from '../src/requests/request.entity.js';
import { RequestsService } from '../src/requests/requests.service.js';
import {
  RequestRuleDto,
  SeriesRequestsDto,
} from '../src/requests/requests.dto.js';
import { LogEntry, LogType } from '../src/server-log/log-entry.entity.js';
import { FakeEngine, magnetFiles } from './fake-engine.js';
import { assertInvariants } from './invariants.js';
import { MediaView, movieView, seriesView } from './title-view.js';
import { createTorrent } from './torrent-fixture.js';

// The downloads directory is read from the environment when the app is imported
const dirs = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  const root = mkdtempSync(join(tmpdir(), 'reiverr-downloads-'));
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
/** The series the quality profiles select releases for, which has a fifth season only */
const QUALITY_ID = '300';

const PACK_MAGNET =
  'magnet:?xt=urn:btih:1111111111111111111111111111111111111111';
const OTHER_PACK_MAGNET =
  'magnet:?xt=urn:btih:2222222222222222222222222222222222222222';
const REDIRECT_MAGNET =
  'magnet:?xt=urn:btih:3333333333333333333333333333333333333333';
const EPISODE_TORRENT = createTorrent('Test.Show.S01E02.1080p.WEB-GRP', [
  { name: 'release-group-1080p.mkv', data: Buffer.alloc(50, 'a') },
  { name: 'readme.txt', data: Buffer.alloc(1, 'b') },
]);
const SEASON_2_TORRENT = createTorrent('Test.Show.S02', [
  { name: 'Test Show 2x01.mkv', data: Buffer.alloc(50, 'c') },
]);
// The movie is the largest video that is not a sample
const MOVIE_TORRENT = createTorrent('Test.Movie.2021.1080p.WEB-GRP', [
  { name: 'Test.Movie.2021.1080p.WEB-GRP.mkv', data: Buffer.alloc(60, 'm') },
  { name: 'sample.mkv', data: Buffer.alloc(5, 's') },
]);

const infoHash = (source: string | Buffer): string =>
  parseTorrent(source).infoHash;

// The releases of the fifth season, which no other series has
const QUALITY_RELEASES = {
  episode720: 'Quality.Show.S05E01.720p.WEB-GRP',
  episode1080: 'Quality.Show.S05E01.1080p.WEB-GRP',
  episode2: 'Quality.Show.S05E02.1080p.WEB-GRP',
  episode4: 'Quality.Show.S05E04.1080p.WEB-GRP',
  pack: 'Quality.Show.S05.1080p.WEB-GRP',
};
const qualityMagnet = (digit: number) =>
  `magnet:?xt=urn:btih:${String(digit).repeat(40)}`;
const QUALITY_720 = String(5).repeat(40);
const QUALITY_1080 = String(6).repeat(40);
const QUALITY_EPISODE_2 = String(7).repeat(40);
const QUALITY_PACK = String(8).repeat(40);
const QUALITY_EPISODE_4 = String(9).repeat(40);
const QUALITY_OTHER_PACK = String(0).repeat(40);

const PACK = infoHash(PACK_MAGNET);
const OTHER_PACK = infoHash(OTHER_PACK_MAGNET);
const REDIRECT = infoHash(REDIRECT_MAGNET);
const EPISODE = infoHash(EPISODE_TORRENT);
const SEASON_2 = infoHash(SEASON_2_TORRENT);
const MOVIE = infoHash(MOVIE_TORRENT);

// Imported files carry the start of the info hash as their version label
const version = (hash: string) => hash.slice(0, 8);

// A magnet link does not say which files the torrent has, its peers do
magnetFiles[PACK] = [
  { path: 'Test.Show.S01/Test.Show.S01E01.1080p.mkv', length: 100 },
  { path: 'Test.Show.S01/Test.Show.S01E02.1080p.mkv', length: 100 },
  { path: 'Test.Show.S01/Test.Show.S01E03.1080p.mkv', length: 100 },
  { path: 'Test.Show.S01/Sample/Test.Show.S01E01.sample.mkv', length: 10 },
  { path: 'Test.Show.S01/info.nfo', length: 1 },
];
magnetFiles[OTHER_PACK] = [
  { path: 'Test.Show.S01.720p/Test.Show.S01E01.720p.mkv', length: 50 },
  { path: 'Test.Show.S01.720p/Test.Show.S01E02.720p.mkv', length: 50 },
];
magnetFiles[REDIRECT] = [{ path: 'Other.Show.S09E09.mkv', length: 50 }];
magnetFiles[QUALITY_720] = [
  { path: 'Quality.Show.S05E01.720p.mkv', length: 50 },
];
magnetFiles[QUALITY_1080] = [
  { path: 'Quality.Show.S05E01.1080p.mkv', length: 100 },
];
magnetFiles[QUALITY_EPISODE_2] = [
  { path: 'Quality.Show.S05E02.1080p.mkv', length: 100 },
];
magnetFiles[QUALITY_EPISODE_4] = [
  { path: 'Quality.Show.S05E04.1080p.mkv', length: 100 },
];
magnetFiles[QUALITY_PACK] = [1, 2, 3].map((episode) => ({
  path: `Quality.Show.S05/Quality.Show.S05E0${episode}.1080p.mkv`,
  length: 100,
}));
magnetFiles[QUALITY_OTHER_PACK] = [1, 2, 3].map((episode) => ({
  path: `Quality.Show.S05.OTHER/Quality.Show.S05E0${episode}.1080p.mkv`,
  length: 100,
}));

const item = (title: string, link: string, seeders: number) => `<item>
  <title>${title}</title>
  <guid>${title}</guid>
  <size>1000</size>
  <link>${link}</link>
  <torznab:attr name="seeders" value="${seeders}" />
  <torznab:attr name="peers" value="${seeders + 5}" />
</item>`;

function startIndexer(): Promise<{
  server: Server;
  url: string;
  requests: URL[];
  /** Releases that appear after the indexer was started, as their items */
  added: string[];
}> {
  const requests: URL[] = [];
  const added: string[] = [];

  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
    requests.push(url);

    if (url.pathname === '/dl/episode') return res.end(EPISODE_TORRENT);
    if (url.pathname === '/dl/other') return res.end(SEASON_2_TORRENT);
    if (url.pathname === '/dl/movie') return res.end(MOVIE_TORRENT);
    if (url.pathname === '/dl/broken') return res.end('<html>Sign in</html>');
    if (url.pathname === '/dl/redirect') {
      return res.writeHead(302, { Location: REDIRECT_MAGNET }).end();
    }
    if (url.searchParams.get('apikey') !== 'secret') {
      return res.end('<error code="100" description="Invalid API Key" />');
    }
    if (url.searchParams.get('t') === 'caps') {
      return res.end(`<caps><searching>
        <search available="yes" supportedParams="q" />
        <tv-search available="yes" supportedParams="q,season,ep,tmdbid" />
        <movie-search available="yes" supportedParams="q,tmdbid,year" />
      </searching></caps>`);
    }

    // Every search answers with everything, as a lenient indexer does
    res.end(`<rss xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel>
      ${item('Test.Show.S01.1080p.WEB-GRP', PACK_MAGNET.replace(/&/g, '&amp;'), 50)}
      ${item('Test.Show.S02.1080p.WEB-GRP', `${origin}/dl/other`, 40)}
      ${item('Test.Show.S01E02.1080p.WEB-GRP', `${origin}/dl/episode`, 9)}
      ${item('Test.Show.S01E02.720p.WEB-GRP', `${origin}/dl/redirect`, 30)}
      ${item('Test.Show.S01E03.1080p.WEB-GRP', `${origin}/dl/broken`, 20)}
      ${item('Test.Movie.2021.1080p.WEB-GRP', `${origin}/dl/movie`, 15)}
      ${item('Test.Movie.2.2024.1080p.WEB-GRP', `${origin}/dl/broken`, 15)}
      ${item(QUALITY_RELEASES.episode720, qualityMagnet(5), 30)}
      ${item(QUALITY_RELEASES.episode1080, qualityMagnet(6), 20)}
      ${added.join('')}
    </channel></rss>`);
  });

  return new Promise((resolve) =>
    server.listen(0, () =>
      resolve({
        server,
        url: `http://localhost:${(server.address() as AddressInfo).port}/torznab/`,
        requests,
        added,
      }),
    ),
  );
}

interface TestUser {
  id: string;
  token: string;
}

/** The cached document of the series of the quality profiles, with the episodes TMDB lists of its fifth season */
const qualityShow = (episodes: number[]) =>
  SeriesMetadata.from({
    id: Number(QUALITY_ID),
    name: 'Quality Show',
    first_air_date: '2021-01-01',
    seasons: [
      {
        season_number: 5,
        episodes: episodes.map((episode_number) => ({ episode_number })),
      },
    ],
  } as any);

describe('Series downloads (e2e)', () => {
  let app: INestApplication<App>;
  let engine: FakeEngine;
  let indexer: Awaited<ReturnType<typeof startIndexer>>;
  let admin: TestUser;
  let viewer: TestUser;

  const api = (
    method: 'get' | 'put' | 'post' | 'delete',
    url: string,
    user = admin,
  ) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${user.token}`);

  const sourcesUrl = `/me/requests/series/${TMDB_ID}/sources`;

  const signIn = (name: string): Promise<TestUser> =>
    request(app.getHttpServer())
      .post('/auth')
      .send({ name, password: 'password' })
      .expect(200)
      .then((res) => ({ id: res.body.user.id, token: res.body.accessToken }));

  const getMediaFiles = (user = admin): Promise<MediaFileDto[]> =>
    api('get', `/library/series/${TMDB_ID}/media-files`, user)
      .expect(200)
      .then((res) => res.body);

  /** The episodes as the page of the series reads them */
  const getStatus = async (user = admin) =>
    seriesView(
      await getRequests(user),
      await getMediaFiles(user),
      await getTorrents(user),
    );

  const getRequests = (user = admin): Promise<SeriesRequestsDto> =>
    api('get', `/me/requests/series/${TMDB_ID}`, user)
      .expect(200)
      .then((res) => res.body);

  const getTorrents = (user = admin): Promise<TorrentWithItemsDto[]> =>
    api('get', `/downloads/series/${TMDB_ID}`, user)
      .expect(200)
      .then((res) => res.body);

  /** The torrents the files of the series came from, which the releases of the torrents view show as on the server */
  const versions = async (user = admin) =>
    [
      ...new Set(
        (await getStatus(user)).files.flatMap((file) => file.infoHash ?? []),
      ),
    ].sort();

  const search = (query: string): Promise<ReleaseDto[]> =>
    api('get', `/indexers/search/series/${TMDB_ID}?${query}`)
      .expect(200)
      .then((res) => res.body);

  const setRequested = (
    episodes: number[],
    requested: boolean,
    { season = 1, user = admin } = {},
  ) =>
    api('put', `/me/requests/series/${TMDB_ID}`, user)
      .send({
        episodes: episodes.map((episode) => ({ season, episode })),
        requested,
      })
      .expect(200);

  /** Selects the release with the given title for season 1, or for an episode of it */
  async function select(
    title: string,
    { episode = 0, user = admin, status = 200 } = {},
  ) {
    const releases = await search(
      episode ? `season=1&episode=${episode}` : 'season=1',
    );
    const target = episode ? `seasons/1/episodes/${episode}` : 'seasons/1';

    return api('put', `${sourcesUrl}/${target}`, user)
      .send({ releaseId: releases.find((r) => r.title === title).id })
      .expect(status);
  }

  /** Forgets the release a user picked for a season, or for an episode of it */
  const clearSelection = (season: number, episode = 0, user = admin) =>
    api(
      'delete',
      `${sourcesUrl}/seasons/${season}${episode ? `/episodes/${episode}` : ''}`,
      user,
    );

  const statuses = (status: { episodes: MediaView[] }) =>
    status.episodes.map((e) => [e.season, e.episode, e.status ?? null]);

  const em = () => app.get(MikroORM).em.fork();

  /**
   * What the requests of a user wait for or have: the info hash of the
   * torrent of their torrent item and of the torrent that their file came from
   */
  async function references(user = admin) {
    const requests = await em().find(
      MediaRequest,
      { userId: user.id },
      { orderBy: { season: 'asc', episode: 'asc' } },
    );
    const bindings = await em().find(RequestBinding, {});
    const torrentItems = await em().find(TorrentItem, {});
    const files = await em().find(MediaFile, {});

    // A reference to a row that is gone would show as undefined
    return requests.map((request) => {
      const binding = bindings.find((b) => b.requestId === request.id);

      return [
        request.season,
        request.episode,
        binding?.torrentItemId
          ? torrentItems.find((i) => i.id === binding.torrentItemId)
              ?.torrentHash
          : null,
        binding?.mediaFileId
          ? files.find((f) => f.id === binding.mediaFileId)?.infoHash
          : null,
      ];
    });
  }

  // The jobs run where the loop would run them
  const settle = () => app.get(JobsService).drain();

  /** The 04:00 crons, with the scans and the cleanup jobs they queue */
  async function cleanUp() {
    await app.get(ScanService).scanNightly();
    await app.get(DeletionService).onCleanupHour();
    await app.get(JobsService).drain();
  }

  const libraryFiles = () =>
    existsSync(dirs.library)
      ? (readdirSync(dirs.library, { recursive: true }) as string[])
          .filter((file) => file.endsWith('.mkv'))
          .sort()
      : [];

  const episodeFile = (episode: number, hash: string) =>
    `Test Show (2020) [tmdbid-100]/Season 1/Test Show - S01E0${episode} - ${version(hash)}.mkv`;

  async function startApp() {
    engine = new FakeEngine();

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MIKRO_ORM_MODULE_OPTIONS)
      .useValue({
        ...mikroOrmConfig,
        dbName: path.join(dirs.root, 'db.sqlite'),
      })
      .overrideProvider(TORRENT_ENGINE)
      .useValue(engine)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.get(MikroORM).migrator.up();
    await app.init();
  }

  beforeAll(async () => {
    indexer = await startIndexer();
    mkdirSync(dirs.library);
    mkdirSync(dirs.movies);
    await startApp();

    await em().insert(
      SeriesMetadata,
      SeriesMetadata.from({
        id: Number(TMDB_ID),
        name: 'Test Show',
        first_air_date: '2020-01-01',
        seasons: [1, 2].map((season_number) => ({
          season_number,
          episodes: [1, 2, 3].map((episode_number) => ({ episode_number })),
        })),
      } as any),
    );
    await em().insert(SeriesMetadata, qualityShow([1, 2, 3]));
    await em().insert(
      MovieMetadata,
      MovieMetadata.from({
        id: Number(MOVIE_ID),
        title: 'Test Movie',
        release_date: '2021-05-05',
      } as any),
    );

    admin = await signIn('admin');
    await api('post', '/users')
      .send({ name: 'viewer', password: 'password', isAdmin: false })
      .expect(201);
    viewer = await signIn('viewer');

    await api('put', '/library/settings')
      .send({
        movieFolders: {},
        seriesFolders: { [dirs.library]: { primary: true } },
        cleanup: 'daily',
      })
      .expect(200);
  });

  // Whatever a case did, the rows of the three modules agree once the jobs
  // have run
  afterEach(async () => {
    await settle();
    await assertInvariants(app.get(EntityManager).fork());
  });

  afterAll(async () => {
    await app.close();
    indexer.server.close();
    rmSync(dirs.root, { recursive: true, force: true });
  });

  it('rejects an indexer that does not answer with capabilities', async () => {
    const res = await api('put', '/indexers')
      .send({ indexers: [{ name: 'Fake', url: indexer.url, apiKey: 'wrong' }] })
      .expect(400);

    expect(res.body.message).toBe('Fake: Invalid API Key');
  });

  it('saves a working indexer', async () => {
    const res = await api('put', '/indexers')
      .send({
        indexers: [{ name: 'Fake', url: indexer.url, apiKey: 'secret' }],
      })
      .expect(200);

    // Its feed is watched unless the admin says otherwise
    expect(res.body.indexers).toMatchObject([
      { name: 'Fake', url: indexer.url, watchFeed: true },
    ]);
    expect(res.body.indexers[0].id).toBeTruthy();
  });

  it('lists only season packs for a season', async () => {
    const releases = await search('season=1');

    expect(releases.map((r) => r.title)).toEqual([
      'Test.Show.S01.1080p.WEB-GRP',
    ]);
    expect(releases[0]).toMatchObject({
      seeders: 50,
      peers: 55,
      size: 1000,
      indexer: 'Fake',
      infoHash: PACK,
      seasons: [1],
      episodes: [],
    });
    // Download links carry the API key of the indexer
    expect(JSON.stringify(releases)).not.toContain('magnet:');
  });

  it('lists the releases of an episode, most seeded first', async () => {
    const releases = await search('season=1&episode=2');

    expect(releases.map((r) => r.title)).toEqual([
      'Test.Show.S01E02.720p.WEB-GRP',
      'Test.Show.S01E02.1080p.WEB-GRP',
    ]);
  });

  it('keeps quality profiles for admins, and serves what each says of the releases of a search', async () => {
    const qualityProfile = {
      name: ' HD ',
      resolutions: [720, 1080],
      prefer: 'resolution',
      codec: 'any',
      acceptsHdr: false,
      maxEpisodeBytes: null,
      maxMovieBytes: null,
      minSeeders: 5,
      indexerIds: null,
      rejectedWords: [' CAM ', 'cam'],
      waitHours: 6,
    };
    const saved = {
      ...qualityProfile,
      name: 'HD',
      resolutions: [1080, 720],
      rejectedWords: ['cam'],
    };
    const create = (body: Record<string, unknown>, user = admin) =>
      api('post', '/indexers/quality-profiles', user).send(body);

    await create(qualityProfile, viewer).expect(403);
    await create({ ...qualityProfile, resolutions: [1080, 360] }).expect(400);
    await create({ ...qualityProfile, rejectedWords: ['web-dl'] }).expect(400);
    const hd = (await create(qualityProfile).expect(201)).body.id;
    expect(
      (await api('get', '/indexers/quality-profiles').expect(200)).body,
    ).toEqual([{ ...saved, id: hd }]);
    const seeded = (
      await create({
        ...qualityProfile,
        resolutions: [1080],
        minSeeders: 10,
      }).expect(201)
    ).body.id;
    await api('put', `/indexers/quality-profiles/${hd}`, viewer)
      .send(qualityProfile)
      .expect(403);
    await api('put', `/indexers/quality-profiles/${hd}`)
      .send({ ...qualityProfile, name: 'HD 1080p' })
      .expect(200);
    // Only the server gives a quality profile its id
    await api('put', '/indexers/quality-profiles/gone')
      .send(qualityProfile)
      .expect(404);

    // Every user selects among them
    const qualityProfiles = await api(
      'get',
      '/indexers/quality-profiles',
      viewer,
    ).expect(200);
    expect(qualityProfiles.body).toMatchObject([
      { ...saved, id: hd, name: 'HD 1080p' },
      { id: seeded, resolutions: [1080], minSeeders: 10 },
    ]);

    const releases = await search('season=1&episode=2');
    expect(
      releases.map(({ title, resolution, isHdr, verdicts }) => ({
        title,
        resolution,
        isHdr,
        verdicts,
      })),
    ).toEqual([
      {
        title: 'Test.Show.S01E02.720p.WEB-GRP',
        resolution: 720,
        isHdr: false,
        verdicts: [
          { qualityProfileId: hd, accepted: true, selected: false },
          {
            qualityProfileId: seeded,
            accepted: false,
            reason: '720p is not accepted',
            selected: false,
          },
        ],
      },
      {
        title: 'Test.Show.S01E02.1080p.WEB-GRP',
        resolution: 1080,
        isHdr: false,
        verdicts: [
          { qualityProfileId: hd, accepted: true, selected: true },
          {
            qualityProfileId: seeded,
            accepted: false,
            reason: '9 seeders, fewer than 10',
            selected: false,
          },
        ],
      },
    ]);

    // A season pack is measured by its size divided by the episodes of its season
    await api('put', `/indexers/quality-profiles/${hd}`)
      .send({ ...qualityProfile, maxEpisodeBytes: 300 })
      .expect(200);
    const [seasonPack] = await search('season=1');
    expect(seasonPack.verdicts[0]).toEqual({
      qualityProfileId: hd,
      accepted: false,
      reason: '333.3 B an episode, over 300 B',
      selected: false,
    });

    await api('delete', `/indexers/quality-profiles/${hd}`, viewer).expect(403);
    await api('delete', `/indexers/quality-profiles/${hd}`).expect(200);
    await api('delete', `/indexers/quality-profiles/${hd}`).expect(404);
    await api('delete', `/indexers/quality-profiles/${seeded}`).expect(200);
    expect(
      (await api('get', '/indexers/quality-profiles').expect(200)).body,
    ).toEqual([]);
    expect((await search('season=1'))[0].verdicts).toEqual([]);
  });

  it('does not download when a torrent is selected but nothing is requested', async () => {
    await select('Test.Show.S01.1080p.WEB-GRP');
    await settle();

    expect(engine.torrents).toEqual([]);
    // The release is kept, nothing knows the torrent yet
    expect(await em().count(Torrent, {})).toBe(0);

    expect((await getRequests()).sources).toEqual([
      {
        season: 1,
        episode: 0,
        release: {
          title: 'Test.Show.S01.1080p.WEB-GRP',
          indexer: 'Fake',
          size: 1000,
          infoHash: PACK,
        },
      },
    ]);
    const status = await getStatus();
    expect(status.episodes).toEqual([]);
    expect(status.files).toEqual([]);
    // A torrent that nothing downloads from is not on the server
    expect(await getTorrents()).toEqual([]);
  });

  it('does not download a requested episode without a torrent', async () => {
    await setRequested([1], true, { season: 2 });
    await settle();

    expect(engine.torrents).toEqual([]);
    expect((await getStatus()).episodes).toEqual([
      {
        season: 2,
        episode: 1,
        requested: true,
        onDisk: false,
        status: 'no-source',
      },
    ]);

    await setRequested([1], false, { season: 2 });
  });

  it('downloads only the requested episodes of a season pack', async () => {
    await setRequested([1, 2], true);
    // The files of a magnet link are known once the torrent runs
    await settle();

    expect(engine.running(PACK).wanted).toEqual([0, 1]);

    const status = await getStatus();
    expect(status.episodes).toMatchObject([
      {
        season: 1,
        episode: 1,
        requested: true,
        onDisk: false,
        status: 'downloading',
        infoHash: PACK,
      },
      {
        season: 1,
        episode: 2,
        requested: true,
        onDisk: false,
        status: 'downloading',
        infoHash: PACK,
      },
    ]);
    // The requests wait for torrent items and have no file yet
    expect(await references()).toEqual([
      [1, 1, PACK, null],
      [1, 2, PACK, null],
    ]);
    // The progress is the torrent's, which any user may look at
    expect(await getTorrents(viewer)).toMatchObject([
      {
        infoHash: PACK,
        status: 'downloading',
        peers: 3,
        torrentItems: [
          { season: 1, episode: 1, status: 'downloading', progress: 0.5 },
          { season: 1, episode: 2, status: 'downloading', progress: 0.5 },
        ],
      },
    ]);
  });

  it('moves a request that has no file yet to the torrent that is selected for its episode', async () => {
    await select('Test.Show.S01E02.1080p.WEB-GRP', { episode: 2 });
    await settle();

    expect(engine.running(PACK).wanted).toEqual([0]);
    // The only video of an episode torrent is used, whatever it is called
    expect(engine.running(EPISODE).wanted).toEqual([0]);
    expect(await references()).toEqual([
      [1, 1, PACK, null],
      [1, 2, EPISODE, null],
    ]);
  });

  it('imports finished episodes as versions with hard links and releases finished torrents', async () => {
    const pack = engine.running(PACK);
    const episode = engine.running(EPISODE);

    episode.download(0);
    await settle();

    expect(libraryFiles()).toEqual([episodeFile(2, EPISODE)]);
    expect(episode.destroyed).toBe(true);
    expect(existsSync(episode.directory)).toBe(false);
    expect(pack.destroyed).toBe(false);

    const source = pack.getFilePath(0);
    pack.download(0);
    const inode = statSync(source).ino;
    await settle();

    expect(libraryFiles()).toEqual([
      episodeFile(1, PACK),
      episodeFile(2, EPISODE),
    ]);
    expect(statSync(path.join(dirs.library, libraryFiles()[0])).ino).toBe(
      inode,
    );
    expect(pack.destroyed).toBe(true);
    expect(existsSync(pack.directory)).toBe(false);
    expect(
      await em().find(LogEntry, { type: LogType.DownloadDeleted }),
    ).toMatchObject([
      {
        message:
          'Deleted the downloaded data of "Test.Show.S01E02.1080p.WEB-GRP"',
        data: { infoHash: EPISODE },
      },
      {
        message: 'Deleted the downloaded data of "Test.Show.S01.1080p.WEB-GRP"',
        data: { directory: pack.directory, infoHash: PACK },
      },
    ]);

    const status = await getStatus();
    expect(status.episodes).toMatchObject([
      {
        season: 1,
        episode: 1,
        requested: true,
        onDisk: true,
        status: 'fulfilled',
        infoHash: PACK,
      },
      {
        season: 1,
        episode: 2,
        requested: true,
        onDisk: true,
        status: 'fulfilled',
        infoHash: EPISODE,
      },
    ]);
    // The requests have the files, and wait for no torrent item any more
    expect(await references()).toEqual([
      [1, 1, null, PACK],
      [1, 2, null, EPISODE],
    ]);
    expect(
      (await getTorrents())
        .map((t) => [t.infoHash, t.status, t.downloadedBytes])
        .sort(),
    ).toEqual(
      [
        [PACK, 'idle', 0],
        [EPISODE, 'idle', 0],
      ].sort(),
    );
    // The torrents the files came from are on the server
    expect(await versions()).toEqual([PACK, EPISODE].sort());

    const files = await api('get', `/library/series/${TMDB_ID}`).expect(200);
    expect(files.body.map((file) => [file.season, file.episodes])).toEqual([
      [1, [1]],
      [1, [2]],
    ]);
    const stream = await api(
      'get',
      `/library/files/${files.body[0].id}/stream`,
    ).expect(200);
    expect(stream.body.toString()).toBe('video 0');

    const indexed = await em().find(
      MediaFile,
      {},
      { orderBy: { episode: 'asc' } },
    );
    expect(indexed.map((file) => [file.managed, file.infoHash])).toEqual([
      [true, PACK],
      [true, EPISODE],
    ]);
  });

  it('replaces the version of an episode when another torrent is selected for it', async () => {
    // The download link of this release redirects to a magnet link
    await select('Test.Show.S01E02.720p.WEB-GRP', { episode: 2 });
    await settle();

    const other = engine.running(REDIRECT);
    expect(other.wanted).toEqual([0]);
    expect(statuses(await getStatus())).toEqual([
      [1, 1, 'fulfilled'],
      [1, 2, 'downloading'],
    ]);
    // The request let go of the file it had
    expect(await references()).toEqual([
      [1, 1, null, PACK],
      [1, 2, REDIRECT, null],
    ]);

    other.download(0);
    await settle();

    expect(libraryFiles()).toEqual(
      [
        episodeFile(1, PACK),
        episodeFile(2, EPISODE),
        episodeFile(2, REDIRECT),
      ].sort(),
    );
    expect(statuses(await getStatus())).toEqual([
      [1, 1, 'fulfilled'],
      [1, 2, 'fulfilled'],
    ]);
    expect(await references()).toEqual([
      [1, 1, null, PACK],
      [1, 2, null, REDIRECT],
    ]);

    // Nothing holds the first version any more. Its file stays until a
    // cleanup and still tells search results that this release is on the server.
    expect(await versions()).toEqual([PACK, REDIRECT, EPISODE].sort());
  });

  it('replaces the files of a season when another torrent is selected for the season, and leaves an episode with a torrent of its own', async () => {
    indexer.added.push(
      item('Test.Show.S01.720p.WEB-GRP', OTHER_PACK_MAGNET, 10),
    );
    await select('Test.Show.S01.720p.WEB-GRP');
    await settle();

    // The first episode goes by the torrent of its season, and lets go of
    // the file it had from the other one; the second goes by its own
    expect(engine.running(OTHER_PACK).wanted).toEqual([0]);
    expect(await references()).toEqual([
      [1, 1, OTHER_PACK, null],
      [1, 2, null, REDIRECT],
    ]);
    expect(statuses(await getStatus())).toEqual([
      [1, 1, 'downloading'],
      [1, 2, 'fulfilled'],
    ]);

    // The version of the first torrent is still in the library, so
    // selecting it again downloads nothing
    await select('Test.Show.S01.1080p.WEB-GRP');
    await settle();
    expect(engine.running(PACK)).toBeUndefined();
    expect(engine.running(OTHER_PACK)).toBeUndefined();
    expect(await references()).toEqual([
      [1, 1, null, PACK],
      [1, 2, null, REDIRECT],
    ]);
    indexer.added.pop();
  });

  it('fails a selection whose download link does not lead to a torrent', async () => {
    const res = await select('Test.Show.S01E03.1080p.WEB-GRP', {
      episode: 3,
      status: 502,
    });

    expect(res.body.message).toContain(
      'Could not get the torrent of "Test.Show.S01E03.1080p.WEB-GRP"',
    );
    expect((await getRequests()).sources).toHaveLength(2);
  });

  it('stops downloading an episode that is no longer requested', async () => {
    await setRequested([3], true);
    await settle();
    expect(engine.running(PACK).wanted).toEqual([2]);

    await setRequested([3], false);
    await settle();
    expect(engine.running(PACK)).toBeUndefined();
    expect(existsSync(path.join(dirs.downloads, PACK))).toBe(false);
  });

  it('gives every user their own sources and shares a torrent between them', async () => {
    await select('Test.Show.S01.1080p.WEB-GRP', { user: viewer });
    await setRequested([3], true, { user: viewer });
    await settle();

    // Both users selected the same release, which is one torrent
    expect(engine.running(PACK).wanted).toEqual([2]);
    expect(await em().count(Torrent, { infoHash: PACK })).toBe(1);

    expect((await getRequests(viewer)).sources).toMatchObject([
      { season: 1, episode: 0, release: { infoHash: PACK } },
    ]);
    const status = await getStatus(viewer);
    expect(status.episodes).toMatchObject([
      { episode: 1, requested: false, onDisk: true },
      { episode: 2, requested: false, onDisk: true },
      { episode: 3, requested: true, onDisk: false, status: 'downloading' },
    ]);
    // The request of the viewer is not the admin's
    expect(statuses(await getStatus())).toEqual([
      [1, 1, 'fulfilled'],
      [1, 2, 'fulfilled'],
    ]);

    // Without the viewer's selection the request, which has no file yet,
    // waits for nothing, and the torrent stops
    await clearSelection(1, 0, viewer).expect(200);
    await settle();

    expect(engine.running(PACK)).toBeUndefined();
    expect(statuses(await getStatus(viewer))).toEqual([
      [1, 1, null],
      [1, 2, null],
      [1, 3, 'no-source'],
    ]);
    expect(await references(viewer)).toEqual([[1, 3, null, null]]);
  });

  it('seeds until the ratio is reached, also after a restart', async () => {
    await api('put', '/downloads/settings')
      .send({ seedRatio: 2, downloadSubtitles: true })
      .expect(200);
    await select('Test.Show.S01.1080p.WEB-GRP', { user: viewer });
    await settle();

    let pack = engine.running(PACK);
    pack.download(2);
    pack.stats.uploaded = 50;
    await settle();

    expect(libraryFiles()).toContain(episodeFile(3, PACK));
    expect(pack.destroyed).toBe(false);
    expect(pack.wanted).toEqual([]);
    expect(await getTorrents(viewer)).toContainEqual(
      expect.objectContaining({
        infoHash: PACK,
        status: 'seeding',
        downloadedBytes: 100,
        uploadedBytes: 50,
      }),
    );

    await app.close();
    expect(pack.destroyed).toBe(true);
    await startApp();
    await settle();

    pack = engine.running(PACK);
    expect(pack).toBeDefined();
    expect(await getTorrents(viewer)).toContainEqual(
      expect.objectContaining({
        infoHash: PACK,
        status: 'seeding',
        downloadedBytes: 100,
        uploadedBytes: 50,
      }),
    );

    pack.stats.uploaded = 150;
    // The counters are stored every 30 seconds
    await app.get(TorrentRuntime).flushAll();
    await settle();

    expect(pack.destroyed).toBe(true);
    expect(existsSync(pack.directory)).toBe(false);
    expect(await getTorrents(viewer)).toContainEqual(
      expect.objectContaining({
        infoHash: PACK,
        status: 'idle',
        downloadedBytes: 0,
        uploadedBytes: 0,
      }),
    );

    await api('put', '/downloads/settings')
      .send({ seedRatio: 0, downloadSubtitles: true })
      .expect(200);
  });

  it('keeps what it knows while the library folder is not mounted', async () => {
    const disk = path.join(dirs.root, 'disk');
    const countFiles = () => em().count(MediaFile);
    const before = statuses(await getStatus(viewer));
    const files = await countFiles();

    // The folder is there with nothing in it
    renameSync(dirs.library, disk);
    mkdirSync(dirs.library);

    // The status is as of the last scan, playing fails
    expect(statuses(await getStatus(viewer))).toEqual(before);
    const { body } = await api(
      'get',
      `/library/series/${TMDB_ID}`,
      viewer,
    ).expect(503);
    expect(body.message).toBe(
      `Library folder "${dirs.library}" is not available: it is empty, but files are indexed in it`,
    );
    await cleanUp();
    await settle();

    expect(await references(viewer)).toEqual([[1, 3, null, PACK]]);
    expect(await countFiles()).toBe(files);
    expect(engine.running(PACK)).toBeUndefined();
    expect(readdirSync(dirs.library)).toEqual([]);

    rmSync(dirs.library, { recursive: true });
    renameSync(disk, dirs.library);

    expect(statuses(await getStatus(viewer))).toEqual(before);
    expect(await references(viewer)).toEqual([[1, 3, null, PACK]]);
  });

  it('downloads a version again when its file is gone from the library', async () => {
    rmSync(path.join(dirs.library, episodeFile(3, PACK)));

    expect(await references(viewer)).toEqual([[1, 3, null, PACK]]);

    // Playing the series notices the missing file. The request no longer
    // has it, and downloads it again from its torrent
    await api('get', `/library/series/${TMDB_ID}`, viewer).expect(200);
    await settle();

    expect(await references(viewer)).toEqual([[1, 3, PACK, null]]);
    expect(engine.running(PACK).wanted).toEqual([2]);
    expect(statuses(await getStatus(viewer))).toEqual([
      [1, 1, null],
      [1, 2, null],
      [1, 3, 'downloading'],
    ]);
    await setRequested([3], false, { user: viewer });
    await settle();
    expect(engine.running(PACK)).toBeUndefined();
  });

  it('shows a torrent that nobody selects as off the server', async () => {
    for (const user of [admin, viewer]) {
      await clearSelection(1, 0, user).expect(200);
    }
    await settle();

    // The admin's request for episode 1 has its file from the torrent
    expect(statuses(await getStatus())).toEqual([
      [1, 1, 'fulfilled'],
      [1, 2, 'fulfilled'],
    ]);

    await setRequested([1], false);
    await setRequested([1], true);
    await settle();

    // Requested again, the episode has nothing to download from, although
    // the file of the torrent is still on disk
    const status = await getStatus();
    expect(statuses(status)).toEqual([
      [1, 1, 'no-source'],
      [1, 2, 'fulfilled'],
    ]);
    expect(status.episodes[0].onDisk).toBe(true);
    expect(await references()).toEqual([
      [1, 1, null, null],
      [1, 2, null, REDIRECT],
    ]);
    expect(await versions()).toEqual([PACK, REDIRECT, EPISODE].sort());
  });

  it('answers a request before the library has looked at it', async () => {
    const resume = app.get(JobsService).pause('requests.reconcileBinding');

    await setRequested([1], true, { season: 2 });
    expect(statuses(await getStatus())).toContainEqual([2, 1, 'no-source']);

    resume();
    await setRequested([1], false, { season: 2 });
    await settle();
  });

  it('requests the next episodes as the user watches, and deletes the requests of the episodes watched before', async () => {
    const rulePath = `/me/requests/series/${TMDB_ID}/rule`;
    const setRule = (rule: Partial<RequestRuleDto>) =>
      api('put', rulePath)
        .send({
          keepNext: null,
          keepWatched: null,
          keepWatchedHours: null,
          upcomingQualityProfileId: null,
          ...rule,
        })
        .expect(200);
    const setPlayState = (season: number, episode: number, playState: object) =>
      api(
        'put',
        `/me/user-data/series/${TMDB_ID}/play-states/seasons/${season}/episodes/${episode}`,
      )
        .send(playState)
        .expect(200);
    const pinSeason1 = (pinned: boolean) =>
      api('put', `/me/requests/series/${TMDB_ID}`)
        .send({
          episodes: [1, 2].map((episode) => ({ season: 1, episode })),
          requested: true,
          pinned,
        })
        .expect(200);
    const season2 = async () =>
      (await getStatus()).episodes
        .filter((e) => e.season === 2)
        .map((e) => [e.episode, e.requested, e.status ?? null]);

    // The first season is watched, with its requests pinned so that the
    // keep settings leave them: the next episode is the first of the second
    // season, which is not watched while it is in progress
    await pinSeason1(true);
    for (const episode of [1, 2, 3]) {
      await setPlayState(1, episode, { watched: true });
    }
    await setPlayState(2, 1, { progress: 0.3 });

    // Download ahead requests nothing that has no source
    await setRule({ keepNext: 1 });
    expect((await getRequests()).rule).toEqual({
      keepNext: 1,
      keepWatched: null,
      keepWatchedHours: null,
      upcomingQualityProfileId: null,
    });
    expect(await season2()).toEqual([]);

    // A source is how the user says what to get: the next episode gets its
    // request. The torrent has a file for the first episode only
    const releases = await search('season=2');
    await api('put', `${sourcesUrl}/seasons/2`)
      .send({
        releaseId: releases.find((r) => r.title.includes('S02')).id,
      })
      .expect(200);
    await settle();
    expect(engine.running(SEASON_2).wanted).toEqual([0]);
    engine.running(SEASON_2).download(0);
    await settle();
    expect(await season2()).toEqual([[1, true, 'fulfilled']]);
    expect((await getRequests()).ruleEffects).toEqual([
      { season: 2, episode: 1, effect: 'requested' },
    ]);

    // Watching an episode requests the next one. Without a keep setting
    // the request of the watched episode stays as it is
    await setPlayState(2, 1, { watched: true });
    await settle();
    expect(await season2()).toEqual([
      [1, true, 'fulfilled'],
      [2, true, 'no-match'],
    ]);

    // Marking it unwatched takes nothing back, and its request is made
    // again when it is deleted
    await setPlayState(2, 1, { watched: false });
    await setRequested([1], false, { season: 2 });
    await settle();
    expect(await season2()).toEqual([
      [1, true, 'fulfilled'],
      [2, true, 'no-match'],
    ]);

    // A watched request that the rule keeps holds on to its file
    await setPlayState(2, 1, { watched: true });
    await setRule({ keepNext: 1, keepWatched: 1 });
    expect(await season2()).toEqual([
      [1, true, 'fulfilled'],
      [2, true, 'no-match'],
    ]);

    // The one before the kept episode is deleted, and nothing holds its
    // file any more
    await setPlayState(2, 2, { watched: true });
    await settle();
    expect(await season2()).toEqual([
      [1, false, null],
      [2, true, 'no-match'],
      [3, true, 'no-match'],
    ]);

    // With everything watched the next episode comes after the last one,
    // which keeps its request
    await setPlayState(2, 3, { watched: true });
    await settle();
    expect(await season2()).toEqual([
      [1, false, null],
      [3, true, 'no-match'],
    ]);

    await setRule({});
    expect((await getRequests()).rule).toEqual({
      keepNext: null,
      keepWatched: null,
      keepWatchedHours: null,
      upcomingQualityProfileId: null,
    });
    await setRequested([3], false, { season: 2 });
    await clearSelection(2).expect(200);
    await pinSeason1(false);
    await setPlayState(1, 1, { watched: false });
    await setPlayState(1, 2, { watched: false });
    await settle();
    expect(await season2()).toEqual([[1, false, null]]);
    expect(engine.running(SEASON_2)).toBeUndefined();
  });

  it('pins the requests of episodes as it makes them, and only requests', async () => {
    const episodes = [{ season: 2, episode: 1 }];
    const setRequests = (body: object) =>
      api('put', `/me/requests/series/${TMDB_ID}`).send({ episodes, ...body });
    const pinned = async () =>
      (await getRequests()).requests
        .filter((r) => r.season === 2)
        .map((r) => [r.episode, r.pinned]);

    await setRequests({ requested: true, pinned: true }).expect(200);
    expect(await pinned()).toEqual([[1, true]]);

    // Requesting again says nothing of the pin
    await setRequested([1, 2], true, { season: 2 });
    expect(await pinned()).toEqual([
      [1, true],
      [2, false],
    ]);

    await setRequests({ requested: true, pinned: false }).expect(200);
    expect(await pinned()).toEqual([
      [1, false],
      [2, false],
    ]);

    await setRequests({ requested: false, pinned: false }).expect(400);
    await setRequests({ requested: true, pinned: 'yes' }).expect(400);

    await setRequested([1, 2], false, { season: 2 });
    await settle();
  });

  it('accepts a rule only with positive limits', async () => {
    const rulePath = `/me/requests/series/${TMDB_ID}/rule`;
    const rule = {
      keepNext: 1,
      keepWatched: null,
      keepWatchedHours: null,
      upcomingQualityProfileId: null,
    };

    await api('put', rulePath)
      .send({ ...rule, keepNext: 0 })
      .expect(400);
    await api('put', rulePath).send({ keepNext: 1 }).expect(400);
    // The upcoming quality profile is said, also when there is none
    await api('put', rulePath)
      .send({ ...rule, upcomingQualityProfileId: undefined })
      .expect(400);
    await api('put', rulePath)
      .send({ ...rule, upcomingQualityProfileId: 'gone' })
      .expect(404);
  });

  it('deletes the imported files that no request holds at a cleanup', async () => {
    const setCleanup = (cleanup: string, status = 200) =>
      api('put', '/library/settings')
        .send({
          movieFolders: {},
          seriesFolders: { [dirs.library]: { primary: true } },
          cleanup,
        })
        .expect(status);
    const cleanedUp = async (user = admin) =>
      (await getStatus(user)).episodes.map((e) => [
        e.season,
        e.episode,
        !!e.cleanupAt,
      ]);
    // The admin's request for episode 2 holds the version that the admin
    // selected. Nothing holds the other version and the other episodes
    const held = episodeFile(2, REDIRECT);
    expect(libraryFiles()).toEqual([
      episodeFile(1, PACK),
      held,
      episodeFile(2, EPISODE),
      `Test Show (2020) [tmdbid-100]/Season 2/Test Show - S02E01 - ${version(SEASON_2)}.mkv`,
    ]);

    await setCleanup('hourly', 400);
    await setCleanup('off');
    expect(await cleanedUp()).toEqual([
      [1, 1, false],
      [1, 2, false],
      [2, 1, false],
    ]);
    await cleanUp();
    expect(libraryFiles()).toHaveLength(4);

    // An episode is cleaned up when none of its files is held, by anyone
    await setCleanup('daily');
    for (const user of [admin, viewer]) {
      expect(await cleanedUp(user)).toEqual([
        [1, 1, true],
        [1, 2, false],
        [2, 1, true],
      ]);
    }
    await cleanUp();

    expect(libraryFiles()).toEqual([held]);
    expect(
      readdirSync(path.join(dirs.library, 'Test Show (2020) [tmdbid-100]')),
    ).toEqual(['Season 1']);
    expect(statuses(await getStatus())).toEqual([
      [1, 1, 'no-source'],
      [1, 2, 'fulfilled'],
    ]);
    expect(await em().count(MediaFile, { managed: true })).toBe(1);

    // Every deletion is in the log, with the file it was
    const deleted = await em().find(LogEntry, { type: LogType.FileDeleted });
    expect(deleted.map((entry) => entry.data.path).sort()).toEqual(
      [
        episodeFile(1, PACK),
        episodeFile(2, EPISODE),
        `Test Show (2020) [tmdbid-100]/Season 2/Test Show - S02E01 - ${version(SEASON_2)}.mkv`,
      ].map((file) => path.join(dirs.library, file)),
    );
    expect(deleted[0].message).toBe(
      `Deleted "${deleted[0].data.path}": no request holds it`,
    );
  });

  it('lets an admin delete from a library folder, with the requests that have the files', async () => {
    const SHOW = 'Test Show (2020) [tmdbid-100]';
    const held = episodeFile(2, REDIRECT);
    const getLibrary = (folder: string, user = admin) =>
      api('get', `/server/library?folder=${encodeURIComponent(folder)}`, user);
    const deleteFromLibrary = (paths: string[], user = admin) =>
      api('post', '/server/library/delete', user).send({
        folder: dirs.library,
        paths,
      });

    // The viewer gets the file that the admin has
    await select('Test.Show.S01E02.720p.WEB-GRP', { episode: 2, user: viewer });
    await setRequested([2], true, { user: viewer });
    await settle();
    expect(await references(viewer)).toEqual([[1, 2, null, REDIRECT]]);

    await getLibrary(dirs.library, viewer).expect(403);
    await deleteFromLibrary([held], viewer).expect(403);
    await getLibrary(dirs.root).expect(400);
    await deleteFromLibrary(['../downloads']).expect(400);

    expect((await getLibrary(dirs.library).expect(200)).body).toEqual([
      { path: SHOW, isDirectory: true, size: 0 },
      { path: `${SHOW}/Season 1`, isDirectory: true, size: 0 },
      {
        path: held,
        isDirectory: false,
        size: 7,
        mediaFileId: expect.any(String),
        managed: true,
        requests: 2,
      },
    ]);

    expect((await deleteFromLibrary([held]).expect(200)).body).toEqual({
      deleted: 1,
      failed: [],
    });
    await settle();

    // Nothing downloads the file again: the requests for it are gone, the
    // sources are not
    expect(libraryFiles()).toEqual([]);
    expect(await references()).toEqual([[1, 1, null, null]]);
    expect(await references(viewer)).toEqual([]);
    expect(engine.running(REDIRECT)).toBeUndefined();
    expect((await getRequests(viewer)).sources).toHaveLength(1);
    expect(
      await em().count(LogEntry, {
        message: `Deleted "${path.join(dirs.library, held)}": deleted by admin`,
      }),
    ).toBe(1);

    await deleteFromLibrary([SHOW]).expect(200);
    expect(readdirSync(dirs.library)).toEqual([]);
  });

  it('scans a library folder by hand and every night, unless it is not mounted', async () => {
    const external = path.join(
      dirs.library,
      'Test Show (2020) [tmdbid-100]/Season 1/Test Show - S01E01.mkv',
    );
    const disk = path.join(dirs.root, 'disk');
    const previewScan = (folder = dirs.library, user = admin) =>
      api(
        'get',
        `/server/library/scan?folder=${encodeURIComponent(folder)}`,
        user,
      );
    const scan = (body: object, user = admin) =>
      api('post', '/server/library/scan', user).send(body);
    const countFiles = () => em().count(MediaFile);
    const failedScans = () =>
      em().count(LogEntry, { type: LogType.ScanFailed });

    const failedBefore = await failedScans();

    mkdirSync(path.dirname(external), { recursive: true });
    writeFileSync(external, 'external');

    await previewScan(dirs.library, viewer).expect(403);
    await scan({ folder: dirs.library }, viewer).expect(403);
    await previewScan(dirs.root).expect(400);

    expect((await previewScan().expect(200)).body).toEqual({
      available: true,
      missing: 0,
      requests: 0,
    });
    expect((await scan({ folder: dirs.library }).expect(200)).body).toEqual({
      added: 1,
      updated: 0,
      forgotten: 0,
      unresolved: [],
      failed: [],
    });
    // The file is external: it plays, but fulfils no request
    expect(
      (await getStatus()).episodes.map((e) => [e.episode, e.onDisk, e.status]),
    ).toEqual([[1, true, 'no-source']]);

    // Not mounted: the nightly scan leaves the index alone and logs it, the
    // admin is warned and can force it
    renameSync(dirs.library, disk);
    mkdirSync(dirs.library);
    await cleanUp();
    expect(await failedScans()).toBe(failedBefore + 1);
    expect(await countFiles()).toBe(1);
    expect((await previewScan().expect(200)).body).toEqual({
      available: false,
      reason: `Library folder "${dirs.library}" is not available: it is empty, but files are indexed in it`,
      missing: 1,
      requests: 0,
    });
    await scan({ folder: dirs.library }).expect(503);
    expect(
      (await scan({ folder: dirs.library, force: true }).expect(200)).body,
    ).toMatchObject({ forgotten: 1 });
    expect(await countFiles()).toBe(0);

    // Mounted again, the nightly scan finds the file
    rmSync(dirs.library, { recursive: true });
    renameSync(disk, dirs.library);
    await cleanUp();
    expect(await failedScans()).toBe(failedBefore + 1);
    expect(await countFiles()).toBe(1);
  });

  it('lets an admin request the files on disk, which the requests then keep', async () => {
    const SHOW = 'Test Show (2020) [tmdbid-100]';
    const requestFromLibrary = (paths: string[]) =>
      api('post', '/server/library/request').send({
        folder: dirs.library,
        paths,
      });

    expect(
      (await requestFromLibrary([`${SHOW}/Season 1`]).expect(200)).body,
    ).toEqual({
      requests: 1,
      skipped: 0,
    });
    await settle();

    const status = await getStatus();
    expect(statuses(status)).toEqual([[1, 1, 'fulfilled']]);
    expect(status.files).toEqual([
      expect.objectContaining({ season: 1, episodes: [1], managed: false }),
    ]);
    expect((await getRequests()).sources).toContainEqual({
      season: 1,
      episode: 1,
      mediaFileId: status.files[0].id,
    });
    expect(await references()).toEqual([[1, 1, null, null]]);
    expect(
      await em().count(RequestBinding, { mediaFileId: { $ne: null } }),
    ).toBe(1);

    // Requested anew, the episode has nothing: the file is external
    await clearSelection(1, 1).expect(200);
    await setRequested([1], false);
    await setRequested([1], true);
    await settle();
    expect(await em().count(RequestBinding, {})).toBe(0);
  });

  it('downloads a file again when a scan forgets it', async () => {
    const scan = (body: object) =>
      api('post', '/server/library/scan').send(body);
    const previewScan = () =>
      api(
        'get',
        `/server/library/scan?folder=${encodeURIComponent(dirs.library)}`,
      );

    await select('Test.Show.S01.1080p.WEB-GRP');
    await settle();
    engine.running(PACK).download(0);
    await settle();
    expect(await references()).toEqual([[1, 1, null, PACK]]);
    const imported = path.join(dirs.library, episodeFile(1, PACK));
    expect(existsSync(imported)).toBe(true);

    rmSync(imported);
    expect((await previewScan().expect(200)).body).toEqual({
      available: true,
      missing: 1,
      requests: 1,
    });
    expect((await scan({ folder: dirs.library }).expect(200)).body).toEqual({
      added: 0,
      updated: 0,
      forgotten: 1,
      unresolved: [],
      failed: [],
    });
    expect(await em().count(MediaFile, { path: imported })).toBe(0);

    // The request was looked at again with the forget, and downloads the
    // file again from its torrent
    await settle();
    expect(await references()).toEqual([[1, 1, PACK, null]]);
    expect(engine.running(PACK).wanted).toEqual([0]);
    engine.running(PACK).download(0);
    await settle();
    expect(await references()).toEqual([[1, 1, null, PACK]]);
    expect(existsSync(imported)).toBe(true);
  });

  it('holds back what does not fit the quota of a user or the disk limit, and lets it through when room is made', async () => {
    await api('post', '/users')
      .send({ name: 'limited', password: 'password', isAdmin: false })
      .expect(201);
    const limited = await signIn('limited');
    const setQuota = (quotaBytes: unknown, user = admin, status = 200) =>
      api('put', `/users/${limited.id}`, user)
        .send({ quotaBytes })
        .expect(status);
    const getUsage = () =>
      api('get', '/me/storage', limited)
        .expect(200)
        .then((res) => res.body);
    const setLimit = (maxDiskUsagePercent: number | null) =>
      api('put', '/library/settings')
        .send({
          movieFolders: {},
          seriesFolders: { [dirs.library]: { primary: true } },
          cleanup: 'daily',
          maxDiskUsagePercent,
        })
        .expect(200);

    // Only admins set quotas, in whole bytes
    await setQuota(10, limited);
    await setQuota(-1, admin, 400);
    await setQuota(1.5, admin, 400);
    expect((await getUsage()).quotaBytes).toBeNull();
    await setQuota(100);
    expect(
      (await api('get', `/users/${limited.id}`).expect(200)).body.quotaBytes,
    ).toBe(100);

    // The version of the first episode in the library takes 7 bytes and
    // fits; a download from the season torrent of 1000 bytes is expected
    // to take 334, which does not
    await select('Test.Show.S01.1080p.WEB-GRP', { user: limited });
    await setRequested([1, 2], true, { user: limited });
    await settle();
    expect(statuses(await getStatus(limited))).toEqual([
      [1, 1, 'fulfilled'],
      [1, 2, 'over-quota'],
    ]);
    expect(await getUsage()).toEqual({
      quotaBytes: 100,
      heldBytes: 7,
      pendingBytes: 0,
    });

    // A quota with room has the request looked at again
    await setQuota(400);
    await settle();
    expect(statuses(await getStatus(limited))).toEqual([
      [1, 1, 'fulfilled'],
      [1, 2, 'downloading'],
    ]);
    expect(await getUsage()).toEqual({
      quotaBytes: 400,
      heldBytes: 7,
      pendingBytes: 334,
    });
    engine.running(PACK).download(1);
    await settle();
    expect(await getUsage()).toEqual({
      quotaBytes: 400,
      heldBytes: 14,
      pendingBytes: 0,
    });

    // At the disk limit nothing more is downloaded, for anyone
    await setLimit(0);
    await setRequested([3], true, { user: limited });
    await settle();
    expect(statuses(await getStatus(limited))).toEqual([
      [1, 1, 'fulfilled'],
      [1, 2, 'fulfilled'],
      [1, 3, 'disk-full'],
    ]);

    await setLimit(null);
    await settle();
    expect(statuses(await getStatus(limited))).toEqual([
      [1, 1, 'fulfilled'],
      [1, 2, 'fulfilled'],
      [1, 3, 'downloading'],
    ]);

    await setRequested([1, 2, 3], false, { user: limited });
    await settle();
  });

  it('lists every torrent for admins, and the torrents of a title for anyone', async () => {
    await api('get', '/downloads/torrents', viewer).expect(403);
    const { body } = await api('get', '/downloads/torrents').expect(200);

    expect(body.map((t) => t.infoHash).sort()).toEqual(
      [PACK, OTHER_PACK, EPISODE, REDIRECT, SEASON_2].sort(),
    );
    expect(body.find((t) => t.infoHash === PACK).torrentItems).toContainEqual(
      expect.objectContaining({ season: 1, episode: 1, status: 'released' }),
    );

    const ofSeries = await getTorrents(viewer);
    expect(ofSeries.map((t) => t.infoHash).sort()).toEqual(
      [PACK, OTHER_PACK, EPISODE, REDIRECT, SEASON_2].sort(),
    );
    expect(
      await api('get', `/downloads/series/999`, viewer).expect(200),
    ).toMatchObject({
      body: [],
    });
  });

  it('rejects requests for episodes that do not exist', async () => {
    await api('put', `/me/requests/series/${TMDB_ID}`)
      .send({ episodes: [{ season: 1, episode: 9 }], requested: true })
      .expect(400);
  });

  it('keeps the download settings for admins', async () => {
    await api('put', '/downloads/settings', viewer)
      .send({ seedRatio: 5 })
      .expect(403);
  });

  it('downloads a movie from the release its user picks, plays it, and cleans it up when nothing holds it', async () => {
    const moviePath = `/me/requests/movies/${MOVIE_ID}`;
    const getMovieStatus = async (user = admin) => {
      const read = (url: string) =>
        api('get', url, user)
          .expect(200)
          .then((res) => res.body);

      return movieView(
        await read(`/me/requests/movies/${MOVIE_ID}`),
        await read(`/library/movies/${MOVIE_ID}/media-files`),
        await read(`/downloads/movies/${MOVIE_ID}`),
      );
    };
    const movieFiles = () =>
      (readdirSync(dirs.movies, { recursive: true }) as string[])
        .filter((file) => file.endsWith('.mkv'))
        .sort();
    const movieFile = `Test Movie (2021) [tmdbid-200]/Test Movie (2021) - ${version(MOVIE)}.mkv`;

    await api('put', '/library/settings')
      .send({
        movieFolders: { [dirs.movies]: { primary: true } },
        seriesFolders: { [dirs.library]: { primary: true } },
        cleanup: 'daily',
      })
      .expect(200);

    // Requested without a source
    await api('put', moviePath).expect(200);
    expect(await getMovieStatus()).toMatchObject({
      requested: true,
      onDisk: false,
      status: 'no-source',
      files: [],
    });
    expect((await api('get', moviePath).expect(200)).body).toMatchObject({
      request: { tmdbId: MOVIE_ID, approved: true },
      rule: { keepWatchedHours: null },
    });

    // The releases of the movie, by its name and year, asked for by its TMDB id
    const releases: ReleaseDto[] = await api(
      'get',
      `/indexers/search/movies/${MOVIE_ID}`,
    )
      .expect(200)
      .then((res) => res.body);
    expect(releases.map((r) => r.title)).toEqual([
      'Test.Movie.2021.1080p.WEB-GRP',
    ]);
    expect(releases[0]).toMatchObject({ seasons: [], episodes: [] });
    expect(
      indexer.requests.some(
        (url) =>
          url.searchParams.get('t') === 'movie' &&
          url.searchParams.get('tmdbid') === MOVIE_ID,
      ),
    ).toBe(true);

    await api('put', `${moviePath}/source`).send({}).expect(400);
    await api('put', `${moviePath}/source`)
      .send({ releaseId: releases[0].id })
      .expect(200);
    await settle();
    expect(await getMovieStatus()).toMatchObject({
      status: 'downloading',
      infoHash: MOVIE,
    });
    expect((await api('get', moviePath).expect(200)).body.source).toEqual({
      release: {
        infoHash: MOVIE,
        title: 'Test.Movie.2021.1080p.WEB-GRP',
        indexer: 'Fake',
        size: 1000,
      },
    });
    expect(
      await api('get', `/downloads/movies/${MOVIE_ID}`).expect(200),
    ).toMatchObject({
      body: [{ infoHash: MOVIE, status: 'downloading' }],
    });
    expect(engine.running(MOVIE).wanted).toEqual([0]);

    engine.running(MOVIE).download(0);
    await settle();
    expect(movieFiles()).toEqual([movieFile]);
    expect(await getMovieStatus()).toMatchObject({
      status: 'fulfilled',
      onDisk: true,
      infoHash: MOVIE,
      files: [{ infoHash: MOVIE, managed: true }],
    });
    const files = await api('get', `/library/movies/${MOVIE_ID}`).expect(200);
    expect(files.body.map((f) => f.fileName)).toEqual([
      `Test Movie (2021) - ${version(MOVIE)}.mkv`,
    ]);
    await api(
      'get',
      `/library/files/${files.body[0].id}/stream`,
      viewer,
    ).expect(200);

    // The rule of a movie: for how long a watched one keeps its file
    await api('put', `${moviePath}/rule`)
      .send({ keepWatchedHours: 0 })
      .expect(400);
    await api('put', `${moviePath}/rule`)
      .send({ keepWatchedHours: 1 })
      .expect(200);
    expect((await api('get', moviePath).expect(200)).body.rule).toEqual({
      keepWatchedHours: 1,
    });
    await api('put', `/me/user-data/movies/${MOVIE_ID}/play-state`)
      .send({ watched: true })
      .expect(200);
    await settle();
    expect(await getMovieStatus()).toMatchObject({
      requested: true,
      status: 'fulfilled',
    });

    // Unrequested, nothing holds the version, and the cleanup deletes it
    await api('delete', `${moviePath}/source`).expect(200);
    await api('delete', moviePath).expect(200);
    await settle();
    expect(await getMovieStatus()).toMatchObject({
      requested: false,
      onDisk: true,
    });
    expect((await getMovieStatus()).cleanupAt).toBeTruthy();
    await cleanUp();
    expect(movieFiles()).toEqual([]);
    expect(await getMovieStatus()).toMatchObject({
      requested: false,
      onDisk: false,
    });

    // Selecting a source requests the movie, and deleting the request keeps the source
    await api('put', `${moviePath}/source`)
      .send({ releaseId: releases[0].id })
      .expect(200);
    await settle();
    expect(await getMovieStatus()).toMatchObject({
      requested: true,
      status: 'downloading',
    });
    await api('delete', moviePath).expect(200);
    await settle();
    expect((await api('get', moviePath).expect(200)).body).toMatchObject({
      source: { release: { infoHash: MOVIE } },
    });
    expect(await getMovieStatus()).toMatchObject({ requested: false });
    expect(engine.running(MOVIE)).toBeUndefined();
    await api('delete', `${moviePath}/source`).expect(200);
  });

  describe('with a quality profile as the source', () => {
    const qualityUrl = `/me/requests/series/${QUALITY_ID}`;
    const HD = {
      name: 'HD',
      resolutions: [1080, 720],
      prefer: 'resolution',
      codec: 'any',
      acceptsHdr: false,
      maxEpisodeBytes: null,
      maxMovieBytes: null,
      minSeeders: 5,
      indexerIds: null,
      rejectedWords: [],
      waitHours: 0,
    };

    /** The id the server gave HD in the first case, which the cases after it share */
    let hd: string;
    const updateHd = (qualityProfile: Record<string, unknown>) =>
      api('put', `/indexers/quality-profiles/${hd}`)
        .send(qualityProfile)
        .expect(200);
    const selectQualityProfile = (
      target: string,
      { user = admin, qualityProfileId = hd, status = 200 } = {},
    ) =>
      api('put', `${qualityUrl}/sources/${target}`, user)
        .send({ qualityProfileId })
        .expect(status);
    const requestEpisodes = (episodes: number[], user = admin) =>
      api('put', qualityUrl, user)
        .send({
          episodes: episodes.map((episode) => ({ season: 5, episode })),
          requested: true,
        })
        .expect(200);
    const getDocument = (user = admin): Promise<SeriesRequestsDto> =>
      api('get', qualityUrl, user)
        .expect(200)
        .then((res) => res.body);
    /** The source of a season (episode 0) or an episode of the fifth season, as the document has it */
    const sourceOf = async (episode: number, user = admin) =>
      (await getDocument(user)).sources.find((s) => s.episode === episode);
    /** How the request of an episode is fulfilled, when its fulfilment says anything of it */
    const fulfilmentOf = async (episode: number, user = admin) => {
      const { requests, fulfilments } = await getDocument(user);
      const request = requests.find((r) => r.episode === episode);

      return fulfilments.find((f) => f.requestId === request.id)?.status;
    };
    const qualityFile = (episode: number, hash: string) =>
      `Quality Show (2021) [tmdbid-${QUALITY_ID}]/Season 5/Quality Show - S05E0${episode} - ${version(hash)}.mkv`;
    const qualityFiles = () =>
      libraryFiles().filter((file) => file.startsWith('Quality Show'));

    it('downloads what the quality profile selects for an episode, once for the users who share it', async () => {
      hd = (
        await api('post', '/indexers/quality-profiles').send(HD).expect(201)
      ).body.id;
      await selectQualityProfile('seasons/5/episodes/1', {
        qualityProfileId: 'gone',
        status: 404,
      });
      await api('put', `${qualityUrl}/sources/seasons/5/episodes/1`)
        .send({ qualityProfileId: hd, releaseId: 'release' })
        .expect(400);
      await api('put', `${qualityUrl}/sources/seasons/5`)
        .send({ mediaFileId: 'file' })
        .expect(400);

      // Selected, and not searched for until a request wants it
      await selectQualityProfile('seasons/5/episodes/1');
      await settle();
      expect((await getDocument()).sources).toEqual([
        { season: 5, episode: 1, qualityProfileId: hd },
      ]);
      expect(await em().count(QualityProfileRelease, {})).toBe(0);

      await selectQualityProfile('seasons/5/episodes/1', { user: viewer });
      await requestEpisodes([1]);
      await requestEpisodes([1], viewer);
      await settle();

      // The higher resolution, with fewer seeders
      const selected = {
        infoHash: QUALITY_1080,
        title: QUALITY_RELEASES.episode1080,
        indexer: 'Fake',
        size: 1000,
      };
      for (const user of [admin, viewer]) {
        expect(await sourceOf(1, user)).toEqual({
          season: 5,
          episode: 1,
          qualityProfileId: hd,
          qualityProfileRelease: {
            release: selected,
            searchedAt: expect.any(String),
            rejectedInfoHashes: [],
          },
        });
        expect(await fulfilmentOf(1, user)).toBe('downloading');
      }
      expect(await em().count(QualityProfileRelease, {})).toBe(1);
      expect(engine.running(QUALITY_720)).toBeUndefined();
      expect(engine.running(QUALITY_1080).wanted).toEqual([0]);
      expect(
        await em().find(TorrentItem, { torrentHash: QUALITY_1080 }),
      ).toHaveLength(1);
      expect(
        await em().find(LogEntry, { type: LogType.ReleaseSelected }),
      ).toMatchObject([
        {
          message: `"${QUALITY_RELEASES.episode1080}" was selected for S5E1 of series ${QUALITY_ID}, of 2 releases, 2 of them accepted`,
          data: { qualityProfileId: hd, infoHash: QUALITY_1080 },
        },
      ]);

      engine.running(QUALITY_1080).download(0);
      await settle();
      expect(qualityFiles()).toEqual([qualityFile(1, QUALITY_1080)]);
      expect(await fulfilmentOf(1)).toBe('fulfilled');
      expect(await fulfilmentOf(1, viewer)).toBe('fulfilled');
    });

    it('has a request wait while the quality profile accepts nothing, and looks again when the quality profile is edited and every night', async () => {
      await selectQualityProfile('seasons/5/episodes/2');
      await requestEpisodes([2]);
      await settle();

      // Searched, and nothing found
      expect(await sourceOf(2)).toEqual({
        season: 5,
        episode: 2,
        qualityProfileId: hd,
        qualityProfileRelease: {
          searchedAt: expect.any(String),
          rejectedInfoHashes: [],
        },
      });
      expect(await fulfilmentOf(2)).toBeUndefined();

      // A release the quality profile rejects changes nothing
      indexer.added.push(item(QUALITY_RELEASES.episode2, qualityMagnet(7), 3));
      await app.get(ReleaseSelectionService).selectWaitingReleases();
      await settle();
      expect((await sourceOf(2)).qualityProfileRelease.release).toBeUndefined();
      expect(engine.running(QUALITY_EPISODE_2)).toBeUndefined();

      // Edited to accept it: what waits is looked at again, what was selected stays
      await updateHd({ ...HD, minSeeders: 1, resolutions: [1080] });
      await settle();
      expect((await sourceOf(2)).qualityProfileRelease.release).toMatchObject({
        infoHash: QUALITY_EPISODE_2,
      });
      expect((await sourceOf(1)).qualityProfileRelease.release).toMatchObject({
        infoHash: QUALITY_1080,
      });
      expect(await fulfilmentOf(2)).toBe('downloading');
      expect(engine.running(QUALITY_EPISODE_2).wanted).toEqual([0]);
      await updateHd(HD);
    });

    it('rejects the release a quality profile selected and downloads the next, for everyone', async () => {
      const reject = (target: string, user = admin) =>
        api('post', `${qualityUrl}/sources/${target}/reject-release`, user);

      // Nothing is selected for the season, which has no source
      await reject('seasons/5').expect(400);
      await reject('seasons/5/episodes/1', viewer).expect(200);
      // The requests keep the files they have until the next release is selected
      expect(await fulfilmentOf(1)).toBe('fulfilled');
      await settle();

      for (const user of [admin, viewer]) {
        expect((await sourceOf(1, user)).qualityProfileRelease).toMatchObject({
          release: {
            infoHash: QUALITY_720,
            title: QUALITY_RELEASES.episode720,
          },
          rejectedInfoHashes: [QUALITY_1080],
        });
        // The release of an episode replaces the file the request has
        expect(await fulfilmentOf(1, user)).toBe('downloading');
      }
      expect(engine.running(QUALITY_720).wanted).toEqual([0]);
      expect(
        await em().find(LogEntry, { type: LogType.ReleaseRejected }),
      ).toMatchObject([
        {
          message: `"${QUALITY_RELEASES.episode1080}" was skipped for S5E1 of series ${QUALITY_ID}`,
          data: { infoHash: QUALITY_1080, userId: viewer.id },
        },
      ]);

      engine.running(QUALITY_720).download(0);
      await settle();
      expect(await fulfilmentOf(1)).toBe('fulfilled');
      expect(qualityFiles()).toContain(qualityFile(1, QUALITY_720));

      // Nothing else is accepted: the requests wait, with the files they have
      await reject('seasons/5/episodes/1').expect(200);
      await settle();
      expect((await sourceOf(1)).qualityProfileRelease).toMatchObject({
        rejectedInfoHashes: [QUALITY_1080, QUALITY_720],
      });
      expect((await sourceOf(1)).qualityProfileRelease.release).toBeUndefined();
      expect(await fulfilmentOf(1)).toBe('fulfilled');
    });

    it('selects a season pack for the quality profile of a season, and nothing else', async () => {
      await selectQualityProfile('seasons/5');
      await requestEpisodes([3]);
      await settle();

      // No season pack is out: the release of an episode is not selected for the season
      expect(await sourceOf(0)).toMatchObject({
        qualityProfileId: hd,
        qualityProfileRelease: { rejectedInfoHashes: [] },
      });
      expect((await sourceOf(0)).qualityProfileRelease.release).toBeUndefined();
      expect(await fulfilmentOf(3)).toBeUndefined();

      indexer.added.push(item(QUALITY_RELEASES.pack, qualityMagnet(8), 50));
      await app.get(ReleaseSelectionService).selectWaitingReleases();
      await settle();
      expect((await sourceOf(0)).qualityProfileRelease.release).toMatchObject({
        infoHash: QUALITY_PACK,
      });
      // Only the episode that goes by the season: the others have their own sources
      expect(engine.running(QUALITY_PACK).wanted).toEqual([2]);
      expect(await fulfilmentOf(3)).toBe('downloading');
    });

    it('replaces the file an episode has from a season pack that is rejected', async () => {
      engine.running(QUALITY_PACK).download(2);
      await settle();
      expect(await fulfilmentOf(3)).toBe('fulfilled');
      expect(qualityFiles()).toContain(qualityFile(3, QUALITY_PACK));

      indexer.added.push(
        item('Quality.Show.S05.1080p.WEB-OTHER', qualityMagnet(0), 40),
      );
      await api(
        'post',
        `${qualityUrl}/sources/seasons/5/reject-release`,
      ).expect(200);
      // The request keeps the file it has until the next season pack is selected
      expect(await fulfilmentOf(3)).toBe('fulfilled');
      await settle();

      expect((await sourceOf(0)).qualityProfileRelease).toMatchObject({
        release: { infoHash: QUALITY_OTHER_PACK },
        rejectedInfoHashes: [QUALITY_PACK],
      });
      // The file from the rejected season pack is let go of, and stays until a cleanup
      expect(await fulfilmentOf(3)).toBe('downloading');
      expect(engine.running(QUALITY_OTHER_PACK).wanted).toEqual([2]);
      expect(qualityFiles()).toContain(qualityFile(3, QUALITY_PACK));
    });

    it('gives the episodes TMDB adds the upcoming quality profile of the series, and requests them as the user gets to them', async () => {
      const setRule = (rule: Partial<RequestRuleDto>, user = admin) =>
        api('put', `${qualityUrl}/rule`, user)
          .send({
            keepNext: null,
            keepWatched: null,
            keepWatchedHours: null,
            upcomingQualityProfileId: null,
            ...rule,
          })
          .expect(200);

      await setRule({ keepNext: 1, upcomingQualityProfileId: hd });
      await settle();
      expect(await getDocument()).toMatchObject({
        rule: { keepNext: 1, upcomingQualityProfileId: hd },
        upcomingAfter: { season: 5, episode: 3 },
      });
      // The episodes TMDB lists are left as they are
      expect((await getDocument()).sources.map((s) => s.episode)).toEqual([
        0, 1, 2,
      ]);

      // The user has watched the season when TMDB adds an episode to it
      await api(
        'put',
        `/me/user-data/series/${QUALITY_ID}/play-states/seasons/5/episodes/3`,
      )
        .send({ watched: true })
        .expect(200);
      for (const episode of [1, 2]) {
        await api(
          'put',
          `/me/user-data/series/${QUALITY_ID}/play-states/seasons/5/episodes/${episode}`,
        )
          .send({ watched: true })
          .expect(200);
      }
      await settle();
      await em().nativeDelete(SeriesMetadata, { tmdbId: QUALITY_ID });
      await em().insert(SeriesMetadata, qualityShow([1, 2, 3, 4]));
      // The run of the night; the document is not stale, so nothing is fetched
      await app.get(RequestsService).reconcileAllRequests({ refresh: true });
      await settle();

      expect(await sourceOf(4)).toMatchObject({
        season: 5,
        episode: 4,
        qualityProfileId: hd,
        // Requested by download ahead and searched for at once: nothing is out
        qualityProfileRelease: { rejectedInfoHashes: [] },
      });
      expect((await getDocument()).upcomingAfter).toEqual({
        season: 5,
        episode: 4,
      });
      expect((await getDocument()).requests.some((r) => r.episode === 4)).toBe(
        true,
      );
      expect(await fulfilmentOf(4)).toBeUndefined();
      // The other user of the series has no upcoming quality profile
      expect(await sourceOf(4, viewer)).toBeUndefined();
    });

    it('searches again for what waits when a release of it appears in the feed of a watched indexer', async () => {
      const syncFeeds = () => app.get(ReleaseSelectionService).syncFeeds();
      const feedRequests = () =>
        indexer.requests.filter(
          ({ searchParams }) =>
            searchParams.get('t') === 'search' && !searchParams.has('q'),
        );
      const matched = async () =>
        (await em().find(LogEntry, { type: LogType.FeedMatched }))
          .map((entry) => entry.message)
          .sort();
      const inFeed = (title: string, episode: number) =>
        `"${title}" in the feed of Fake is a release of S5E${episode} of series ${QUALITY_ID}`;
      const setWatchFeed = async (watchFeed: unknown, status = 200) => {
        const { indexers } = (await api('get', '/indexers').expect(200)).body;

        await api('put', '/indexers')
          .send({ indexers: [{ ...indexers[0], watchFeed }] })
          .expect(status);
      };

      // The fourth episode waits, and the first, whose releases were rejected.
      // Nothing of a feed has been seen: everything in it is new
      await syncFeeds();
      expect(feedRequests()).toHaveLength(1);
      expect(Object.fromEntries(feedRequests()[0].searchParams)).toMatchObject({
        cat: '2000,5000',
        limit: '100',
      });
      const ofFirstEpisode = [
        inFeed(QUALITY_RELEASES.episode1080, 1),
        inFeed(QUALITY_RELEASES.episode720, 1),
      ];
      expect(await matched()).toEqual(ofFirstEpisode);
      // The feed only has the indexers searched: what was rejected stays so
      await settle();
      expect((await sourceOf(1)).qualityProfileRelease.release).toBeUndefined();

      // What a feed had the last time is not new
      await syncFeeds();
      expect(feedRequests()).toHaveLength(2);
      expect(await matched()).toEqual(ofFirstEpisode);

      // A feed that is not watched is not read
      indexer.added.push(item(QUALITY_RELEASES.episode4, qualityMagnet(9), 20));
      await setWatchFeed('yes', 400);
      await setWatchFeed(false);
      await syncFeeds();
      await settle();
      expect(feedRequests()).toHaveLength(2);
      expect((await sourceOf(4)).qualityProfileRelease.release).toBeUndefined();

      // Watched again, and new as a whole after the indexers were saved
      await setWatchFeed(true);
      await syncFeeds();
      expect(await matched()).toEqual(
        [
          ...ofFirstEpisode,
          ...ofFirstEpisode,
          inFeed(QUALITY_RELEASES.episode4, 4),
        ].sort(),
      );
      await settle();
      expect((await sourceOf(4)).qualityProfileRelease.release).toMatchObject({
        infoHash: QUALITY_EPISODE_4,
        title: QUALITY_RELEASES.episode4,
      });
      expect(await fulfilmentOf(4)).toBe('downloading');
      expect(engine.running(QUALITY_EPISODE_4).wanted).toEqual([0]);
    });

    it('lists the releases of a series under another name unless manual searches are strict, and has no quality profile select them unless automatic searches are not', async () => {
      const REUNION = 'Quality.Show.Reunion.S05E04.1080p.WEB-GRP';
      const REUNION_HASH = String(4).repeat(40);
      // Named after another series, and the most seeded of the episode
      indexer.added.push(item(REUNION, qualityMagnet(4), 99));
      const search = async (): Promise<ReleaseDto[]> =>
        (
          await api(
            'get',
            `/indexers/search/series/${QUALITY_ID}?season=5&episode=4`,
            viewer,
          ).expect(200)
        ).body;
      const verdictOf = (releases: ReleaseDto[], title: string) =>
        releases
          .find((release) => release.title === title)
          ?.verdicts.find((verdict) => verdict.qualityProfileId === hd);
      const setSearchSettings = (
        settings: Partial<SearchSettingsDto>,
        { user = admin, status = 200 } = {},
      ) =>
        api('put', '/indexers/search-settings', user)
          .send(settings)
          .expect(status);
      /** The info hash of the release the quality profile selects for the episode now */
      const selected = async () =>
        (
          await app.get(QualityProfilesService).findRelease(
            hd,
            {
              mediaType: MediaType.Series,
              tmdbId: QUALITY_ID,
              season: 5,
              episode: 4,
            },
            [],
          )
        ).release?.infoHash;

      // A manual search lists what the indexers answer with, and the
      // quality profiles go by the name
      expect(
        (await api('get', '/indexers/search-settings').expect(200)).body,
      ).toEqual({ strictManualSearches: false, strictAutomaticSearches: true });
      let releases = await search();
      expect(releases.map((release) => release.title)).toEqual([
        REUNION,
        QUALITY_RELEASES.episode4,
      ]);
      expect(verdictOf(releases, REUNION)).toEqual({
        qualityProfileId: hd,
        accepted: false,
        reason: 'Not named after the series',
        selected: false,
      });
      expect(verdictOf(releases, QUALITY_RELEASES.episode4)).toMatchObject({
        accepted: true,
        selected: true,
      });
      expect(await selected()).toBe(QUALITY_EPISODE_4);

      await setSearchSettings({ strictManualSearches: true }, { status: 400 });
      const strict = {
        strictManualSearches: true,
        strictAutomaticSearches: true,
      };
      await setSearchSettings(strict, { user: viewer, status: 403 });
      await setSearchSettings(strict);
      expect((await search()).map((release) => release.title)).toEqual([
        QUALITY_RELEASES.episode4,
      ]);

      // Without either, a release with the numbers is one of the series,
      // and this one the best of them
      await setSearchSettings({
        strictManualSearches: false,
        strictAutomaticSearches: false,
      });
      releases = await search();
      expect(verdictOf(releases, REUNION)).toMatchObject({
        accepted: true,
        selected: true,
      });
      expect(await selected()).toBe(REUNION_HASH);

      await setSearchSettings({
        strictManualSearches: false,
        strictAutomaticSearches: true,
      });
    });

    it('deletes the sources of a quality profile with it', async () => {
      await api('delete', `/indexers/quality-profiles/${hd}`).expect(200);
      await settle();
      // And the upcoming quality profile of the rule, whose limits stay
      expect(await getDocument()).toMatchObject({
        rule: { keepNext: 1, upcomingQualityProfileId: null },
      });
      expect((await getDocument()).upcomingAfter).toBeUndefined();

      for (const user of [admin, viewer]) {
        expect((await getDocument(user)).sources).toEqual([]);
      }
      expect(await em().count(QualityProfileRelease, {})).toBe(0);
      // A request keeps the file it has, and lets go of what it waited for
      expect(await fulfilmentOf(1)).toBe('fulfilled');
      expect(await fulfilmentOf(3)).toBeUndefined();
      expect(engine.running(QUALITY_PACK)).toBeUndefined();
    });
  });
});
