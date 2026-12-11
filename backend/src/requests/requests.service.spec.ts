import { RequestContext } from '@mikro-orm/core';
import { MikroORM } from '@mikro-orm/sqlite';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MediaType, SelectionTarget } from '../common/common.dto.js';
import { transactional } from '../common/transaction.utils.js';
import { IndexersService, Release } from '../indexers/indexers.service.js';
import { QualityProfilesService } from '../indexers/quality-profiles.service.js';
import { Job, JobStatus } from '../jobs/job.entity.js';
import { EventsService } from '../events/events.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { MetadataService } from '../metadata/metadata.service.js';
import mikroOrmConfig from '../mikro-orm.config.js';
import { PlayState } from '../user-data/play-state.entity.js';
import { User } from '../users/user.entity.js';
import { RequestSource } from './request-source.entity.js';
import { RequestRule } from './request-rule.entity.js';
import { MediaRequest } from './request.entity.js';
import { RequestSourcesService } from './request-sources.service.js';
import { PlayStatesService } from '../user-data/play-states.service.js';
import { TitleState } from '../user-data/title-state.entity.js';
import { TitleStateService } from '../user-data/title-state.service.js';
import { RequestsService } from './requests.service.js';

const SERIES = '100';
const MOVIE = '200';
const PACK = '1'.repeat(40);
const EPISODE = '2'.repeat(40);
const HOUR = 60 * 60 * 1000;

describe('RequestsService', () => {
  let orm: MikroORM;
  let requests: RequestsService;
  let requestSources: RequestSourcesService;
  let events: EventsService;
  let jobs: JobsService;
  let userId: string;
  /** The episodes TMDB lists of the series, by season */
  let seasons: Record<number, number[]>;
  const getSeriesByTmdbId = vi.fn();

  const request = <T>(run: () => Promise<T>) =>
    RequestContext.create(orm.em, run);

  const release = (id: string, infoHash: string): Release => ({
    id,
    guid: id,
    indexer: 'test',
    indexerIds: ['test'],
    title: id,
    size: 1,
    seeders: 1,
    peers: 1,
    infoHash,
    magnetUrl: `magnet:?xt=urn:btih:${infoHash}`,
    seasons: [1],
    episodes: [],
    isNamedAfterTitle: true,
  });
  const releases = new Map([
    ['pack', release('pack', PACK)],
    ['episode', release('episode', EPISODE)],
  ]);
  const indexers = {
    getQualityProfile: async (id: string) => {
      if (!['hd', 'uhd'].includes(id)) {
        throw new NotFoundException('Quality profile not found');
      }

      return { id };
    },
    getRelease: (id: string) => releases.get(id),
    resolveRelease: vi.fn(
      async ({ infoHash, title, indexer, size, magnetUrl }: Release) => ({
        infoHash,
        title,
        indexer,
        size,
        magnetUrl,
      }),
    ),
  };

  const requestEpisodes = (episodes: number[], pinned?: boolean) =>
    request(() =>
      requests.setEpisodeRequests({
        userId,
        tmdbId: SERIES,
        episodes: episodes.map((episode) => ({ season: 1, episode })),
        requested: true,
        pinned,
      }),
    );

  /** A request that is not approved, which nothing creates any more but the gates still go by */
  const insertUnapproved = (episode: number) => {
    const row = new MediaRequest();
    row.userId = userId;
    row.tmdbId = SERIES;
    row.mediaType = MediaType.Series;
    row.season = 1;
    row.episode = episode;

    return orm.em.fork().insert(row);
  };

  const unrequestEpisodes = (episodes: number[]) =>
    request(() =>
      requests.setEpisodeRequests({
        userId,
        tmdbId: SERIES,
        episodes: episodes.map((episode) => ({ season: 1, episode })),
        requested: false,
      }),
    );

  const setRule = (limits: Partial<RequestRule>) =>
    request(() =>
      requests.setRule(
        { userId, mediaType: MediaType.Series, tmdbId: SERIES },
        {
          keepNext: null,
          keepWatched: null,
          keepWatchedHours: null,
          upcomingQualityProfileId: null,
          ...limits,
        },
      ),
    );
  /** Applies the rule of the pair, as every writer and the nightly run do */
  const reconcile = () =>
    transactional(orm.em.fork(), (tx) =>
      requests.reconcileRequests(tx, {
        userId,
        mediaType: MediaType.Series,
        tmdbId: SERIES,
      }),
    );

  /** Writes the play state of an episode, as the play states service does, and reconciles the requests */
  const setPlayState = async (
    episode: number,
    watched: boolean,
    watchedAt: Date | null,
  ) => {
    const em = orm.em.fork();
    const where = {
      userId,
      mediaType: MediaType.Series,
      tmdbId: SERIES,
      season: 1,
      episode,
    };
    const playState = await em.findOne(PlayState, where);
    if (playState) {
      await em.nativeUpdate(PlayState, where, { watched, watchedAt });
    } else {
      await em.insert(PlayState, {
        ...new PlayState(),
        ...where,
        watched,
        watchedAt,
      });
    }
    await transactional(em, (tx) =>
      requests.reconcileRequests(tx, {
        userId,
        mediaType: MediaType.Series,
        tmdbId: SERIES,
      }),
    );
  };

  /** Marks an episode watched at a time; without one, as an episode marked watched before the time was stored */
  const watch = (episode: number, at: Date | null = new Date()) =>
    setPlayState(episode, true, at);
  /** Unwatched, or in progress: a play state that is not watched */
  const unwatch = (episode: number) => setPlayState(episode, false, null);
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR);

  const target = (episode: number): SelectionTarget => ({
    userId,
    mediaType: MediaType.Series,
    tmdbId: SERIES,
    season: 1,
    episode,
  });
  const movieTarget = (): SelectionTarget => ({
    userId,
    mediaType: MediaType.Movie,
    tmdbId: MOVIE,
    season: 0,
    episode: 0,
  });
  const select = (episode: number, releaseId: string) =>
    request(() => requestSources.selectRelease(target(episode), releaseId));
  const clear = (episode: number) =>
    request(() => requestSources.clearSelection(target(episode)));

  const rows = () =>
    orm.em
      .fork()
      .find(
        MediaRequest,
        { mediaType: MediaType.Series },
        { orderBy: { episode: 'asc' } },
      );

  /** The episodes that have a request */
  const requested = async () => (await rows()).map((r) => r.episode);
  const pinned = async () => (await rows()).map((r) => [r.episode, r.pinned]);

  const sourceOf = async (episode: number) => {
    const row = (await rows()).find((r) => r.episode === episode);
    const { source } = await request(() =>
      requests.readRequestWithSource(orm.em, row.id),
    );

    return source;
  };

  const rule = () =>
    orm.em.fork().findOne(RequestRule, { userId, tmdbId: SERIES });

  const sources = () =>
    orm.em
      .fork()
      .find(
        RequestSource,
        { userId, tmdbId: SERIES },
        { orderBy: { season: 'asc', episode: 'asc' } },
      );

  /** The episodes of the requests the library is to look at, and the ids of requests that are gone */
  const reconciled = async () => {
    const jobs = await orm.em.fork().find(Job, {
      type: 'requests.reconcileBinding',
      status: JobStatus.Queued,
    });
    const requests = await rows();

    return jobs
      .map(
        (job) =>
          requests.find((r) => r.id === job.payload.requestId)?.episode ??
          `gone:${job.payload.requestId}`,
      )
      .sort();
  };
  const forgetJobs = () => orm.em.fork().nativeDelete(Job, {});

  beforeEach(async () => {
    orm = await MikroORM.init({ ...mikroOrmConfig, dbName: ':memory:' });
    await orm.migrator.up();

    const user = new User();
    user.name = 'user';
    user.passwordHash = '';
    await orm.em.fork().insert(user);
    userId = user.id;

    seasons = { 1: [1, 2, 3, 4] };
    const series = () => ({
      tmdbSeries: {
        seasons: Object.entries(seasons).map(([season, episodes]) => ({
          season_number: Number(season),
          episodes: episodes.map((episode_number) => ({ episode_number })),
        })),
      },
    });
    getSeriesByTmdbId.mockReset().mockImplementation(async () => series());
    const metadata = {
      getSeriesByTmdbId,
      findCachedSeries: async () => series(),
      getMovieByTmdbId: async () => ({ tmdbMovie: {} }),
    };
    indexers.resolveRelease.mockClear();
    events = new EventsService();
    jobs = new JobsService(orm.em, events);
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
    requests = new RequestsService(
      orm.em,
      metadata as unknown as MetadataService,
      indexers as unknown as QualityProfilesService,
      playStates,
      jobs,
      events,
    );
    requestSources = new RequestSourcesService(
      orm.em,
      metadata as unknown as MetadataService,
      indexers as unknown as IndexersService,
      indexers as unknown as QualityProfilesService,
      requests,
    );
  });

  afterEach(() => orm.close());

  it('says what the rule does with the requests of the episodes', async () => {
    const effects = async () => {
      const { intent } = await request(() =>
        requests.describeSeriesIntent(userId, SERIES),
      );

      return intent.ruleEffects.map((e) => [e.season, e.episode, e.effect]);
    };

    await select(0, 'pack');
    expect(await effects()).toEqual([]);

    await setRule({ keepNext: 2, keepWatched: 1 });
    expect(await effects()).toEqual([
      [1, 1, 'requested'],
      [1, 2, 'requested'],
    ]);

    await watch(1);
    await watch(2);
    expect(await effects()).toEqual([
      [1, 1, 'deleted'],
      [1, 3, 'requested'],
      [1, 4, 'requested'],
    ]);
  });

  it('tells the clients of the user about a change of a title, with or without requests of it', async () => {
    const emit = vi.spyOn(events, 'emit');
    const told = {
      type: 'requests',
      userId,
      data: { mediaType: MediaType.Series, tmdbId: SERIES },
    };

    await select(0, 'pack');
    expect(emit).toHaveBeenCalledWith(told);

    emit.mockClear();
    await setRule({ keepNext: 1 });
    expect(emit).toHaveBeenCalledWith(told);

    emit.mockClear();
    await requestEpisodes([1]);
    expect(emit).toHaveBeenCalledWith(told);

    // Download ahead makes the request again
    emit.mockClear();
    await unrequestEpisodes([1]);
    expect(emit).toHaveBeenCalledWith(told);

    emit.mockClear();
    await request(() =>
      requestSources.clearSelection({
        userId,
        mediaType: MediaType.Series,
        tmdbId: SERIES,
        season: 1,
        episode: 0,
      }),
    );
    expect(emit).toHaveBeenCalledWith(told);
  });

  it('has the library look at a new request, and at the requests whose source changes', async () => {
    await requestEpisodes([1, 2]);
    expect(await requested()).toEqual([1, 2]);
    expect(await reconciled()).toEqual([1, 2]);

    // Requesting again makes nothing
    await forgetJobs();
    await requestEpisodes([1, 2]);
    expect(await reconciled()).toEqual([]);

    await select(0, 'pack');
    expect(await reconciled()).toEqual([1, 2]);
  });

  it('keeps the release a user picks as the source of the season, resolved', async () => {
    await requestEpisodes([1, 2]);
    await select(0, 'pack');
    expect(indexers.resolveRelease).toHaveBeenCalledTimes(1);

    const pack = {
      infoHash: PACK,
      title: 'pack',
      indexer: 'test',
      size: 1,
      magnetUrl: `magnet:?xt=urn:btih:${PACK}`,
    };
    expect(await sources()).toMatchObject([
      { season: 1, episode: 0, kind: 'torrent', ...pack },
    ]);
    // A selection makes no rule row
    expect(await rule()).toBeNull();
    expect(await sourceOf(1)).toEqual({
      kind: 'torrent',
      release: pack,
      forEpisode: false,
    });

    // An episode's own torrent wins over the season's, as its only video
    await forgetJobs();
    await select(2, 'episode');
    expect(await sources()).toMatchObject([
      { season: 1, episode: 0, infoHash: PACK },
      { season: 1, episode: 2, kind: 'torrent', infoHash: EPISODE },
    ]);
    expect(await sourceOf(2)).toMatchObject({
      kind: 'torrent',
      release: { infoHash: EPISODE },
      forEpisode: true,
    });
    expect(await sourceOf(1)).toMatchObject({ release: { infoHash: PACK } });
    // Only the requests in scope are looked at
    expect(await reconciled()).toEqual([2]);

    // Clearing the episode's torrent falls back to the season's
    await forgetJobs();
    expect(await clear(2)).toBe(true);
    expect(await sourceOf(2)).toMatchObject({ release: { infoHash: PACK } });
    expect(await reconciled()).toEqual([2]);
    expect(await clear(2)).toBe(false);
    expect(await clear(0)).toBe(true);
    expect(await sourceOf(2)).toBeUndefined();
    expect(await sources()).toEqual([]);

    // A pick replaces the one before it
    await select(0, 'pack');
    await select(0, 'episode');
    expect(await sources()).toMatchObject([
      { season: 1, episode: 0, infoHash: EPISODE },
    ]);
  });

  it('refuses a release that is not in the search cache any more, and an episode the series does not have', async () => {
    await expect(select(0, 'expired')).rejects.toThrow(NotFoundException);
    await expect(select(9, 'pack')).rejects.toThrow(NotFoundException);
    await expect(requestEpisodes([9])).rejects.toThrow(BadRequestException);
  });

  it('requests the next episodes that have a source as the user watches, and requests them again', async () => {
    await setRule({ keepNext: 2 });
    expect(await requested()).toEqual([]);

    // A source is how the user says what to get
    await select(0, 'pack');
    expect(await requested()).toEqual([1, 2]);
    expect(await reconciled()).toEqual([1, 2]);

    await forgetJobs();
    await watch(1);
    expect(await requested()).toEqual([1, 2, 3]);
    expect(await reconciled()).toEqual([3]);

    // A request download ahead makes is made again when it is deleted
    await forgetJobs();
    const [, second] = await rows();
    await unrequestEpisodes([2]);
    expect(await requested()).toEqual([1, 2, 3]);
    expect(await reconciled()).toEqual([2, `gone:${second.id}`]);

    // An episode in progress is not watched, and an episode marked unwatched
    // is the next one again: nothing ahead of it goes
    await watch(2);
    await unwatch(3);
    expect(await requested()).toEqual([1, 2, 3, 4]);
    await unwatch(1);
    expect(await requested()).toEqual([1, 2, 3, 4]);
  });

  it('applies the rule of a pair in the job that a changed watched flag enqueues', async () => {
    const pair = { userId, mediaType: MediaType.Series, tmdbId: SERIES };
    requests.onModuleInit();
    await setRule({ keepNext: 1 });
    await select(0, 'pack');
    expect(await requested()).toEqual([1]);

    // As user-data writes a play state: with the job, in one transaction
    await transactional(orm.em.fork(), async (tx) => {
      await tx.insert(PlayState, {
        ...new PlayState(),
        ...pair,
        season: 1,
        episode: 1,
        watched: true,
        watchedAt: new Date(),
      });
      await jobs.enqueue(tx, 'requests.reconcileRequests', pair);
      await jobs.enqueue(tx, 'requests.reconcileRequests', pair);
    });
    expect(await requested()).toEqual([1]);
    expect(
      await orm.em.fork().count(Job, { type: 'requests.reconcileRequests' }),
    ).toBe(1);

    await jobs.drain();
    expect(await requested()).toEqual([1, 2]);
  });

  it('requests nothing for the watched episodes after the next one, and nothing without a source', async () => {
    await setRule({ keepNext: 3 });
    await watch(2);
    await select(2, 'episode');
    await select(3, 'episode');

    // The first episode is the next one and has no source, the second is watched
    expect(await requested()).toEqual([3]);

    // A request made by hand stays, wherever it is
    await requestEpisodes([4]);
    expect(await requested()).toEqual([3, 4]);
  });

  it('deletes the requests before the episodes the keep settings keep, counted from the next episode', async () => {
    await requestEpisodes([1, 2, 3, 4]);
    await setRule({ keepWatched: 1 });
    await watch(1);
    await watch(2);
    expect(await requested()).toEqual([2, 3, 4]);

    // An episode watched out of order comes after the next one
    await watch(4);
    expect(await requested()).toEqual([2, 3, 4]);

    // With everything watched the next episode comes after the last one,
    // and the library lets go of what the deleted requests had
    await forgetJobs();
    await watch(3);
    expect(await requested()).toEqual([4]);
    expect(await reconciled()).toEqual([
      expect.stringMatching(/^gone:/),
      expect.stringMatching(/^gone:/),
    ]);
  });

  it('keeps the requests of the episodes watched lately', async () => {
    await requestEpisodes([1, 2, 3, 4]);
    await setRule({ keepWatchedHours: 24 });

    await watch(1, hoursAgo(30));
    await watch(2, hoursAgo(20));
    expect(await requested()).toEqual([2, 3, 4]);

    // The limit expires with time
    await setRule({ keepWatchedHours: 12 });
    expect(await requested()).toEqual([3, 4]);

    // An episode watched before the time was stored was watched long ago
    await watch(3, null);
    expect(await requested()).toEqual([4]);
  });

  it('deletes with both limits only what neither of them keeps', async () => {
    await requestEpisodes([1, 2, 3, 4]);
    await setRule({ keepWatched: 1, keepWatchedHours: 24 });

    await watch(1, hoursAgo(30));
    await watch(2, hoursAgo(20));
    await watch(3, hoursAgo(25));
    expect(await requested()).toEqual([2, 3, 4]);
  });

  it('keeps a pinned request whatever the keep settings say, and a request they delete only when it is made pinned', async () => {
    await requestEpisodes([1, 2, 3, 4]);
    await requestEpisodes([1], true);
    await setRule({ keepWatched: 1 });
    await watch(1);
    await watch(2);
    await watch(3);
    expect(await pinned()).toEqual([
      [1, true],
      [3, false],
      [4, false],
    ]);

    // A request of an episode before the kept ones is gone as it is made
    await requestEpisodes([2]);
    expect(await requested()).toEqual([1, 3, 4]);
    await requestEpisodes([2], true);
    expect(await pinned()).toEqual([
      [1, true],
      [2, true],
      [3, false],
      [4, false],
    ]);

    // Requesting again leaves the pin
    await requestEpisodes([2]);
    expect(await requested()).toEqual([1, 2, 3, 4]);

    // Unpinned, a request is the rule's again, at once
    await forgetJobs();
    await requestEpisodes([1], false);
    expect(await requested()).toEqual([2, 3, 4]);
    expect(await reconciled()).toEqual([expect.stringMatching(/^gone:/)]);
  });

  it('deletes nothing without a keep setting, and nothing without a rule', async () => {
    await requestEpisodes([1, 2]);
    await watch(1, hoursAgo(100));
    await watch(2, hoursAgo(100));
    expect(await requested()).toEqual([1, 2]);

    await setRule({ keepNext: 1 });
    expect(await requested()).toEqual([1, 2]);
  });

  it('makes a file the source of an episode', async () => {
    await requestEpisodes([2]);
    await request(() => requestSources.selectFile(target(2), 'file-1'));

    expect(await sources()).toMatchObject([
      { season: 1, episode: 2, kind: 'file', mediaFileId: 'file-1' },
    ]);
    expect(await sourceOf(2)).toEqual({ kind: 'file', mediaFileId: 'file-1' });
    expect(await requested()).toEqual([2]);
    expect(await reconciled()).toEqual([2]);
  });

  it('requests the episodes of files for a user, pointed at the files', async () => {
    await insertUnapproved(2);
    const file = (id: string, mediaType: MediaType, episode = 1) => ({
      id,
      mediaType,
      tmdbId: SERIES,
      season: 1,
      episode,
      lastEpisode: episode,
    });

    expect(
      await request(() =>
        requests.requestFiles(userId, [
          { ...file('f1', MediaType.Series, 2), lastEpisode: 3 },
          file('f2', MediaType.Series, 3),
          { ...file('f3', MediaType.Movie), tmdbId: MOVIE, season: 0 },
          { ...file('f5', MediaType.Movie), tmdbId: MOVIE, season: 0 },
          file('f4', MediaType.Series, 9),
        ]),
      ),
    ).toEqual({ requests: 3, skipped: 1 });

    // The request that waited for approval is approved too
    expect((await rows()).map((r) => [r.episode, r.approved])).toEqual([
      [2, true],
      [3, true],
    ]);
    // The first file of an episode gets it
    expect(await sourceOf(2)).toEqual({ kind: 'file', mediaFileId: 'f1' });
    expect(await sourceOf(3)).toEqual({ kind: 'file', mediaFileId: 'f1' });
    // The movie likewise, with its first file
    const {
      intent: { request: movie },
    } = await request(() => requests.describeMovieIntent(userId, MOVIE));
    expect(movie).toMatchObject({ approved: true });
    expect(
      (await request(() => requests.readRequestWithSource(orm.em, movie.id)))
        .source,
    ).toEqual({ kind: 'file', mediaFileId: 'f3' });
    expect(await reconciled()).toEqual([2, 3, `gone:${movie.id}`]);
  });

  it('deletes requests and has the library let go of what they had', async () => {
    await requestEpisodes([1, 2]);
    await select(0, 'pack');
    await forgetJobs();
    const [first] = await rows();

    expect(
      await transactional(orm.em.fork(), (tx) =>
        requests.deleteRequests(tx, [first.id]),
      ),
    ).toBe(1);
    expect(await requested()).toEqual([2]);
    expect(await reconciled()).toEqual([`gone:${first.id}`]);

    await forgetJobs();
    await unrequestEpisodes([2]);
    expect(await rows()).toEqual([]);
    expect(await reconciled()).toHaveLength(1);
  });

  it('requests a movie, and keeps it as long as its rule says', async () => {
    const readMovie = async () => {
      const { intent } = await request(() =>
        requests.describeMovieIntent(userId, MOVIE),
      );
      const row = intent.request;
      return (
        row && request(() => requests.readRequestWithSource(orm.em, row.id))
      );
    };
    const movieRule = () =>
      orm.em.fork().findOne(RequestRule, {
        userId,
        mediaType: MediaType.Movie,
        tmdbId: MOVIE,
      });

    await request(() => requests.createMovieRequest(userId, MOVIE));
    const created = await orm.em.fork().findOneOrFail(MediaRequest, {
      userId,
      mediaType: MediaType.Movie,
      tmdbId: MOVIE,
    });
    expect(created).toMatchObject({
      mediaType: MediaType.Movie,
      season: 0,
      episode: 0,
      approved: true,
    });
    expect((await readMovie()).source).toBeUndefined();
    expect(await reconciled()).toEqual([`gone:${created.id}`]);

    // A torrent picked for the movie is wanted for the movie itself
    await request(() => requestSources.selectRelease(movieTarget(), 'episode'));
    expect((await readMovie()).source).toMatchObject({
      kind: 'torrent',
      release: { infoHash: EPISODE },
      forEpisode: true,
    });
    expect(
      await orm.em.fork().find(RequestSource, { mediaType: MediaType.Movie }),
    ).toMatchObject([
      { season: 0, episode: 0, kind: 'torrent', infoHash: EPISODE },
    ]);
    expect(await movieRule()).toBeNull();
    expect(await reconciled()).toEqual([`gone:${created.id}`]);

    // A file instead, then nothing: the request stays without a source
    await request(() => requestSources.selectFile(movieTarget(), 'f1'));
    expect((await readMovie()).source).toEqual({
      kind: 'file',
      mediaFileId: 'f1',
    });
    expect(
      await request(() => requestSources.clearSelection(movieTarget())),
    ).toBe(true);
    expect((await readMovie()).source).toBeUndefined();
    expect(await movieRule()).toBeNull();

    // The rule of a movie keeps a watched one for a time
    await request(() =>
      requests.setRule(
        { userId, mediaType: MediaType.Movie, tmdbId: MOVIE },
        {
          keepNext: null,
          keepWatched: null,
          keepWatchedHours: 12,
          upcomingQualityProfileId: null,
        },
      ),
    );
    expect(await movieRule()).toMatchObject({ keepWatchedHours: 12 });
    const watch = async (watchedAt: Date) => {
      const em = orm.em.fork();
      await em.insert(PlayState, {
        ...new PlayState(),
        userId,
        mediaType: MediaType.Movie,
        tmdbId: MOVIE,
        season: 0,
        episode: 0,
        watched: true,
        watchedAt,
      });
      await transactional(em, (tx) =>
        requests.reconcileRequests(tx, {
          userId,
          mediaType: MediaType.Movie,
          tmdbId: MOVIE,
        }),
      );
    };
    const recently = hoursAgo(6);
    await watch(recently);
    expect(await readMovie()).toBeDefined();

    await orm.em.fork().nativeDelete(PlayState, {});
    await watch(hoursAgo(24));
    expect(await readMovie()).toBeUndefined();

    // Deleting a request
    await orm.em.fork().nativeDelete(PlayState, {});
    await request(() => requests.createMovieRequest(userId, MOVIE));
    expect(
      await request(() => requests.deleteMovieRequest(userId, MOVIE)),
    ).toBe(1);
    expect(await readMovie()).toBeUndefined();
  });

  it('requests a movie when a source is selected for it, and keeps the one when the other goes', async () => {
    const readMovie = async () =>
      (await request(() => requests.describeMovieIntent(userId, MOVIE))).intent;
    const unrequest = () =>
      request(() => requests.deleteMovieRequest(userId, MOVIE));

    await request(() => requestSources.selectRelease(movieTarget(), 'episode'));
    const selected = await readMovie();
    expect(selected.request).toMatchObject({
      season: 0,
      episode: 0,
      approved: true,
    });
    expect(selected.source).toMatchObject({ release: { infoHash: EPISODE } });
    // The fulfilment looks at the request that was made
    expect(await reconciled()).toEqual([`gone:${selected.request.id}`]);

    // Deleting the request keeps the source
    expect(await unrequest()).toBe(1);
    expect(await readMovie()).toMatchObject({
      source: { release: { infoHash: EPISODE } },
    });
    expect((await readMovie()).request).toBeUndefined();

    // A file and a quality profile request it too
    await request(() => requestSources.selectFile(movieTarget(), 'f1'));
    expect((await readMovie()).request).toBeDefined();
    await unrequest();
    await request(() =>
      requestSources.selectQualityProfile(movieTarget(), 'hd'),
    );
    expect(await readMovie()).toMatchObject({
      request: { season: 0, episode: 0 },
      source: { qualityProfileId: 'hd' },
    });

    // Unselecting the source keeps the request
    await request(() => requestSources.clearSelection(movieTarget()));
    expect((await readMovie()).request).toBeDefined();
    expect((await readMovie()).source).toBeUndefined();

    // A source of a season or an episode requests nothing
    await select(0, 'pack');
    await select(2, 'episode');
    expect(await requested()).toEqual([]);
  });

  describe('the upcoming quality profile', () => {
    const marker = async () => {
      const row = await rule();

      return row && [row.upcomingAfterSeason, row.upcomingAfterEpisode];
    };
    /** The sources of the series as [season, episode, what they are] */
    const sourceList = async () =>
      (await sources()).map((source) => [
        source.season,
        source.episode,
        source.qualityProfileId ?? source.kind,
      ]);
    const episodeTarget = (season: number, episode: number) => ({
      ...target(episode),
      season,
    });

    it('gives the episodes TMDB adds after it was selected the quality profile as their source, once', async () => {
      await setRule({ upcomingQualityProfileId: 'hd' });

      // The episodes listed now are left as they are: the marker is past them
      expect(await rule()).toMatchObject({
        keepNext: null,
        upcomingQualityProfileId: 'hd',
      });
      expect(await marker()).toEqual([1, 4]);
      expect(await sourceList()).toEqual([]);
      const { intent } = await request(() =>
        requests.describeSeriesIntent(userId, SERIES),
      );
      expect(intent.rule.upcomingQualityProfileId).toBe('hd');
      expect(intent.upcomingAfter).toEqual({ season: 1, episode: 4 });

      // TMDB adds a season, and the user selects a torrent for its second
      // episode before the rule is applied: an episode keeps its own source
      seasons[2] = [1, 2];
      await request(() =>
        requestSources.selectRelease(episodeTarget(2, 2), 'episode'),
      );
      expect(await sourceList()).toEqual([
        [2, 1, 'hd'],
        [2, 2, 'torrent'],
      ]);
      expect(await marker()).toEqual([2, 2]);

      // An episode the user unselects stays unselected
      await request(() => requestSources.clearSelection(episodeTarget(2, 1)));
      await reconcile();
      expect(await sourceList()).toEqual([[2, 2, 'torrent']]);

      // Another quality profile leaves the marker where it is
      await setRule({ upcomingQualityProfileId: 'uhd' });
      expect(await marker()).toEqual([2, 2]);
      expect(await sourceList()).toEqual([[2, 2, 'torrent']]);
      // An episode that appears before the marker is never looked at
      seasons[1].push(5);
      seasons[2].push(3);
      await reconcile();
      expect(await sourceList()).toEqual([
        [2, 2, 'torrent'],
        [2, 3, 'uhd'],
      ]);
      expect(await marker()).toEqual([2, 3]);

      // Off: the rule has nothing left, and the sources stay
      await setRule({ upcomingQualityProfileId: null });
      expect(await rule()).toBeNull();
      expect(
        (await request(() => requests.describeSeriesIntent(userId, SERIES)))
          .intent.upcomingAfter,
      ).toBeUndefined();
      expect(await sourceList()).toHaveLength(2);

      // Selected again: from the last episode listed now
      seasons[3] = [1];
      await setRule({ upcomingQualityProfileId: 'hd' });
      expect(await marker()).toEqual([3, 1]);
      expect(await sourceList()).toHaveLength(2);
    });

    it('starts before the first episode of a series that has none', async () => {
      seasons = {};
      await setRule({ upcomingQualityProfileId: 'hd' });
      expect(await marker()).toEqual([0, 0]);

      // Specials are outside the watch order
      seasons = { 0: [1], 1: [1] };
      await reconcile();
      expect(await sourceList()).toEqual([[1, 1, 'hd']]);
      expect(await marker()).toEqual([1, 1]);
    });

    it('requests an episode in the pass that gives it its source, when download ahead reaches it', async () => {
      await setRule({ keepNext: 1, upcomingQualityProfileId: 'hd' });
      for (const episode of [1, 2, 3, 4]) await watch(episode);
      expect(await requested()).toEqual([]);

      seasons[2] = [1, 2];
      await forgetJobs();
      await reconcile();
      expect(await sourceList()).toEqual([
        [2, 1, 'hd'],
        [2, 2, 'hd'],
      ]);
      // The next episode is requested before any release of it is out
      expect((await rows()).map((r) => [r.season, r.episode])).toEqual([
        [2, 1],
      ]);
      const selections = await orm.em.fork().find(Job, {
        type: 'requests.selectRelease',
        status: JobStatus.Queued,
      });
      expect(selections.map((job) => job.payload)).toEqual([
        {
          qualityProfileId: 'hd',
          mediaType: MediaType.Series,
          tmdbId: SERIES,
          season: 2,
          episode: 1,
        },
      ]);
    });

    it('has the fulfilment look at a request whose episode gets its source', async () => {
      await setRule({ upcomingQualityProfileId: 'hd' });
      seasons[1].push(5);
      // Requested before the rule was applied to the new episode
      const row = new MediaRequest();
      Object.assign(row, {
        userId,
        tmdbId: SERIES,
        mediaType: MediaType.Series,
        season: 1,
        episode: 5,
        approved: true,
      });
      await orm.em.fork().insert(row);

      await reconcile();
      expect(await sourceList()).toEqual([[1, 5, 'hd']]);
      expect(await reconciled()).toEqual([5]);
    });

    it('refuses a quality profile that does not exist, and one for a movie', async () => {
      await expect(
        setRule({ upcomingQualityProfileId: 'gone' }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        request(() =>
          requests.setRule(
            { userId, mediaType: MediaType.Movie, tmdbId: MOVIE },
            {
              keepNext: null,
              keepWatched: null,
              keepWatchedHours: null,
              upcomingQualityProfileId: 'hd',
            },
          ),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(await rule()).toBeNull();
    });

    it('goes with a quality profile that is deleted, and leaves the limits of the rule', async () => {
      await setRule({ keepNext: 2, upcomingQualityProfileId: 'hd' });
      await request(() => requestSources.selectQualityProfile(target(1), 'hd'));
      const forget = () =>
        transactional(orm.em.fork(), (tx) =>
          requests.forgetQualityProfile(tx, 'hd'),
        );

      await forget();
      expect(await rule()).toMatchObject({
        keepNext: 2,
        upcomingQualityProfileId: null,
        upcomingAfterSeason: null,
        upcomingAfterEpisode: null,
      });
      expect(await sourceList()).toEqual([]);

      // A rule that had nothing else goes
      await setRule({ upcomingQualityProfileId: 'hd' });
      await forget();
      expect(await rule()).toBeNull();
    });

    it('reads the documents of the series again before the nightly run, and goes on when one cannot be read', async () => {
      await setRule({ keepNext: 1, upcomingQualityProfileId: 'hd' });
      for (const episode of [1, 2, 3, 4]) await watch(episode);
      seasons[2] = [1];

      // At boot nothing is fetched
      getSeriesByTmdbId.mockClear();
      await request(() => requests.reconcileAllRequests());
      expect(getSeriesByTmdbId).not.toHaveBeenCalled();
      // The cached document has the episode all the same
      expect(await sourceList()).toEqual([[2, 1, 'hd']]);

      seasons[2].push(2);
      getSeriesByTmdbId.mockRejectedValueOnce(new Error('TMDB is down'));
      await request(() => requests.reconcileAllRequests({ refresh: true }));
      expect(getSeriesByTmdbId).toHaveBeenCalledWith(SERIES, true);
      expect(await sourceList()).toEqual([
        [2, 1, 'hd'],
        [2, 2, 'hd'],
      ]);
    });
  });
});
