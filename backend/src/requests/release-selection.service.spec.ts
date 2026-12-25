import { RequestContext } from '@mikro-orm/core';
import { MikroORM } from '@mikro-orm/sqlite';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  MediaType,
  QualityProfileTarget,
  Target,
  SelectionTarget,
} from '../common/common.dto.js';
import { EventsService } from '../events/events.service.js';
import { IndexersService, Release } from '../indexers/indexers.service.js';
import { QualityProfilesService } from '../indexers/quality-profiles.service.js';
import { Job, JobStatus } from '../jobs/job.entity.js';
import { JobsService } from '../jobs/jobs.service.js';
import { MetadataService } from '../metadata/metadata.service.js';
import mikroOrmConfig from '../mikro-orm.config.js';
import { LogEntry } from '../server-log/log-entry.entity.js';
import { ServerLogService } from '../server-log/server-log.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { User } from '../users/user.entity.js';
import { QualityProfileRelease } from './quality-profile-release.entity.js';
import { ReleaseSelectionService } from './release-selection.service.js';
import { RequestSource } from './request-source.entity.js';
import { RequestSourcesService } from './request-sources.service.js';
import { MediaRequest } from './request.entity.js';
import { PlayState } from '../user-data/play-state.entity.js';
import { PlayStatesService } from '../user-data/play-states.service.js';
import { TitleState } from '../user-data/title-state.entity.js';
import { TitleStateService } from '../user-data/title-state.service.js';
import { RequestsService } from './requests.service.js';

const SERIES = '100';
const MOVIE = '200';
const HD = 'hd';
const UHD = 'uhd';
const HOUR = 60 * 60 * 1000;
const hash = (digit: number) => String(digit).repeat(40);

describe('ReleaseSelectionService', () => {
  let orm: MikroORM;
  let requests: RequestsService;
  let requestSources: RequestSourcesService;
  let releaseSelection: ReleaseSelectionService;
  let events: EventsService;
  let jobs: JobsService;
  let userId: string;
  let otherUserId: string;

  /** The quality profiles of the settings */
  let qualityProfiles: { id: string; name: string }[];
  /** What the indexers have that a quality profile accepts for a target, the release it prefers first */
  let accepted: Map<string, Release[]>;
  /** Until when a quality profile waits for a better release of a target */
  let waits: Map<string, Date>;
  /** The episodes that the feeds of the indexers have a new release of */
  let inFeeds: number[];

  const key = (qualityProfileId: string, season: number, episode: number) =>
    `${qualityProfileId}:${season}:${episode}`;
  const release = (title: string, infoHash: string): Release => ({
    id: title,
    guid: title,
    indexer: 'test',
    indexerIds: ['test'],
    title,
    size: 1000,
    seeders: 10,
    peers: 10,
    infoHash,
    magnetUrl: `magnet:?xt=urn:btih:${infoHash}`,
    seasons: [1],
    episodes: [],
    isNamedAfterTitle: true,
  });
  const PACK = release('Show.S01.1080p', hash(1));
  const EPISODE_2 = release('Show.S01E02.1080p', hash(2));
  const EPISODE_2_OTHER = release('Show.S01E02.720p', hash(3));
  const FILM = release('Movie.2021.1080p', hash(4));

  /** A release as resolveRelease gives it */
  const resolved = ({
    infoHash,
    title,
    indexer,
    size,
    magnetUrl,
  }: Release) => ({
    infoHash,
    title,
    indexer,
    size,
    magnetUrl,
  });

  const indexers = {
    getRelease: (id: string) => (id === PACK.id ? PACK : undefined),
    resolveRelease: async (release: Release) => resolved(release),
    getQualityProfile: async (id: string) => {
      const qualityProfile = qualityProfiles.find(
        (existing) => existing.id === id,
      );
      if (!qualityProfile) {
        throw new NotFoundException('Quality profile not found');
      }

      return qualityProfile;
    },
    findFeedMatches: vi.fn(async (targets: Target[]) =>
      targets
        .filter((target) => inFeeds.includes(target.episode))
        .map((target) => ({
          target,
          title: `Show.S01E0${target.episode}.1080p`,
          indexer: 'Feed',
        })),
    ),
    findRelease: vi.fn(
      async (
        qualityProfileId: string,
        target: { season: number; episode: number },
        rejectedInfoHashes: string[],
      ) => {
        const releases = accepted.get(
          key(qualityProfileId, target.season, target.episode),
        );
        const waitUntil = waits.get(
          key(qualityProfileId, target.season, target.episode),
        );
        const release = (releases ?? []).find(
          ({ infoHash }) => !rejectedInfoHashes.includes(infoHash),
        );
        const counts = {
          found: releases?.length ?? 0,
          accepted: releases?.length ?? 0,
          unresolved: 0,
        };
        if (waitUntil) return { waitUntil, ...counts };

        return { release: release && resolved(release), ...counts };
      },
    ),
  };

  const request = <T>(run: () => Promise<T>) =>
    RequestContext.create(orm.em, run);

  const target = (episode: number, user = userId): SelectionTarget => ({
    userId: user,
    mediaType: MediaType.Series,
    tmdbId: SERIES,
    season: 1,
    episode,
  });
  const movieTarget: () => SelectionTarget = () => ({
    userId,
    mediaType: MediaType.Movie,
    tmdbId: MOVIE,
    season: 0,
    episode: 0,
  });
  const qualityProfileTarget = (
    episode: number,
    qualityProfileId = HD,
  ): QualityProfileTarget => ({
    qualityProfileId,
    mediaType: MediaType.Series,
    tmdbId: SERIES,
    season: 1,
    episode,
  });

  const selectQualityProfile = (
    episode: number,
    qualityProfileId = HD,
    user = userId,
  ) =>
    request(() =>
      requestSources.selectQualityProfile(
        target(episode, user),
        qualityProfileId,
      ),
    );
  const requestEpisodes = (episodes: number[], user = userId) =>
    request(() =>
      requests.setEpisodeRequests({
        userId: user,
        tmdbId: SERIES,
        episodes: episodes.map((episode) => ({ season: 1, episode })),
        requested: true,
      }),
    );
  const reject = (episode: number, user = userId) =>
    request(() => releaseSelection.rejectRelease(target(episode, user)));
  /** Runs the jobs of the release selection and of the intent; those of the fulfilment stay queued */
  const drain = () => jobs.drain();

  const rows = (user = userId) =>
    orm.em
      .fork()
      .find(
        MediaRequest,
        { userId: user, mediaType: MediaType.Series },
        { orderBy: { episode: 'asc' } },
      );
  /** What the fulfilment reads as the source of the request of an episode */
  const sourceOf = async (episode: number, user = userId) => {
    const row = (await rows(user)).find((r) => r.episode === episode);
    const { source } = await request(() =>
      requests.readRequestWithSource(orm.em, row.id),
    );

    return source;
  };
  const qualityProfileReleases = () =>
    orm.em
      .fork()
      .find(
        QualityProfileRelease,
        {},
        { orderBy: { qualityProfileId: 'asc', season: 'asc', episode: 'asc' } },
      );
  /** The payloads of the queued jobs of a type, in an order of their own: jobs enqueued in one transaction have one time */
  const queued = async (type: string) =>
    (await orm.em.fork().find(Job, { type, status: JobStatus.Queued }))
      .map((job) => job.payload)
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  /** The episodes of the user's requests the fulfilment is to look at */
  const reconciled = async (user = userId) => {
    const payloads = await queued('requests.reconcileBinding');
    const requests = await rows(user);

    return requests
      .filter((r) => payloads.some((payload) => payload.requestId === r.id))
      .map((r) => r.episode);
  };
  const forgetJobs = (type = 'requests.reconcileBinding') =>
    orm.em.fork().nativeDelete(Job, { type });
  const logged = async () =>
    (
      await orm.em.fork().find(LogEntry, {}, { orderBy: { createdAt: 'asc' } })
    ).map((entry) => [entry.type, entry.message]);

  beforeEach(async () => {
    orm = await MikroORM.init({ ...mikroOrmConfig, dbName: ':memory:' });
    await orm.migrator.up();

    const [user, other] = ['user', 'other'].map((name) => {
      const user = new User();
      user.name = name;
      user.passwordHash = '';

      return user;
    });
    await orm.em.fork().insert(user);
    await orm.em.fork().insert(other);
    userId = user.id;
    otherUserId = other.id;

    qualityProfiles = [
      { id: HD, name: 'HD 1080p' },
      { id: UHD, name: '4K' },
    ];
    accepted = new Map();
    waits = new Map();
    inFeeds = [];
    indexers.findRelease.mockClear();
    indexers.findFeedMatches.mockClear();

    const series = {
      tmdbSeries: {
        seasons: [
          {
            season_number: 1,
            episodes: [1, 2, 3, 4].map((episode_number) => ({
              episode_number,
            })),
          },
        ],
      },
    };
    const metadata = {
      getSeriesByTmdbId: async () => series,
      findCachedSeries: async () => series,
      getMovieByTmdbId: async () => ({ tmdbMovie: {} }),
    };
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
    releaseSelection = new ReleaseSelectionService(
      orm.em,
      jobs,
      requests,
      indexers as unknown as IndexersService,
      indexers as unknown as QualityProfilesService,
      new ServerLogService(orm.em, new SettingsService(orm.em)),
      events,
    );
    requests.onModuleInit();
    releaseSelection.onModuleInit();
  });

  afterEach(() => orm.close());

  it('gives a request under a quality profile a source at once, which is resolved when the quality profile has selected a release', async () => {
    await selectQualityProfile(2);
    expect(await orm.em.fork().find(RequestSource, {})).toMatchObject([
      { season: 1, episode: 2, kind: 'quality-profile', qualityProfileId: HD },
    ]);
    // Nothing is searched for before a request wants it
    expect(await queued('requests.selectRelease')).toEqual([]);

    await requestEpisodes([2]);
    expect(await sourceOf(2)).toBeUndefined();
    expect(await queued('requests.selectRelease')).toEqual([
      qualityProfileTarget(2),
    ]);
    const [{ id }] = await orm.em.fork().find(MediaRequest, {});
    const active = () =>
      request(() => requests.findActiveRequestIds(orm.em, [id]));
    expect(await active()).toEqual([]);

    // Nothing is accepted yet: the request waits
    await forgetJobs();
    await drain();
    expect(indexers.findRelease).toHaveBeenCalledTimes(1);
    expect(indexers.findRelease).toHaveBeenCalledWith(
      HD,
      { mediaType: MediaType.Series, tmdbId: SERIES, season: 1, episode: 2 },
      [],
    );
    const [waiting] = await qualityProfileReleases();
    expect(waiting).toMatchObject({
      ...qualityProfileTarget(2),
      infoHash: null,
      title: null,
      waitUntil: null,
      rejectedInfoHashes: [],
    });
    expect(waiting.searchedAt).toBeInstanceOf(Date);
    expect(await sourceOf(2)).toBeUndefined();
    expect(await reconciled()).toEqual([]);
    expect(await queued('requests.selectRelease')).toEqual([]);

    // The search of the night finds a release
    accepted.set(key(HD, 1, 2), [EPISODE_2]);
    const emit = vi.spyOn(events, 'emit');
    await request(() => releaseSelection.selectWaitingReleases());
    await drain();
    expect(await qualityProfileReleases()).toMatchObject([
      {
        ...qualityProfileTarget(2),
        infoHash: EPISODE_2.infoHash,
        title: EPISODE_2.title,
        indexer: 'test',
        size: 1000,
        magnetUrl: EPISODE_2.magnetUrl,
      },
    ]);
    // The release of the episode is its only video, as one picked by hand
    expect(await sourceOf(2)).toEqual({
      kind: 'torrent',
      release: {
        infoHash: EPISODE_2.infoHash,
        title: EPISODE_2.title,
        indexer: 'test',
        size: 1000,
        magnetUrl: EPISODE_2.magnetUrl,
      },
      forEpisode: true,
    });
    expect(await active()).toEqual([id]);
    expect(await reconciled()).toEqual([2]);
    expect(emit).toHaveBeenCalledWith({
      type: 'requests',
      userId,
      data: { mediaType: MediaType.Series, tmdbId: SERIES },
    });
    expect(await logged()).toEqual([
      [
        'release.selected',
        '"Show.S01E02.1080p" was selected for S1E2 of series 100, of 1 releases, 1 of them accepted',
      ],
    ]);

    // What was selected stays, whatever the indexers have later
    accepted.set(key(HD, 1, 2), [EPISODE_2_OTHER]);
    indexers.findRelease.mockClear();
    await request(() => releaseSelection.selectWaitingReleases());
    await jobs.enqueue(
      orm.em.fork(),
      'requests.selectRelease',
      qualityProfileTarget(2),
    );
    await drain();
    expect(indexers.findRelease).not.toHaveBeenCalled();
    expect(await sourceOf(2)).toMatchObject({
      release: { infoHash: EPISODE_2.infoHash },
    });
  });

  it('refuses a quality profile that does not exist', async () => {
    await expect(selectQualityProfile(2, 'gone')).rejects.toThrow(
      NotFoundException,
    );
    await expect(selectQualityProfile(9)).rejects.toThrow(NotFoundException);
  });

  it('searches for nothing that no request wants', async () => {
    await selectQualityProfile(0);
    await jobs.enqueue(
      orm.em.fork(),
      'requests.selectRelease',
      qualityProfileTarget(0),
    );
    await drain();

    expect(indexers.findRelease).not.toHaveBeenCalled();
    expect(await qualityProfileReleases()).toEqual([]);

    // Nor is it among what waits
    await request(() => releaseSelection.selectWaitingReleases());
    expect(await queued('requests.selectRelease')).toEqual([]);
  });

  it('searches again for a target whose first search a restart interrupted', async () => {
    await selectQualityProfile(2);
    await requestEpisodes([2]);
    accepted.set(key(HD, 1, 2), [EPISODE_2]);
    // What a start makes of the search that ran when the server stopped:
    // it wrote no quality profile release, and its job is not run again
    await orm.em.fork().nativeUpdate(
      Job,
      { type: 'requests.selectRelease' },
      {
        status: JobStatus.Failed,
        error: 'Interrupted by a restart',
        finishedAt: new Date(),
      },
    );
    await drain();
    expect(await qualityProfileReleases()).toEqual([]);
    expect(await sourceOf(2)).toBeUndefined();

    // The target waits by its source, which the start and the night go by
    await request(() => releaseSelection.selectWaitingReleases());
    expect(await queued('requests.selectRelease')).toEqual([
      qualityProfileTarget(2),
    ]);
    await drain();
    expect(await sourceOf(2)).toMatchObject({
      release: { infoHash: EPISODE_2.infoHash },
    });
  });

  it('has the quality profiles that wait for a target select again when a release of it appears in a feed', async () => {
    const syncFeeds = () => request(() => releaseSelection.syncFeeds());

    // No feed is read while nothing waits
    await selectQualityProfile(2);
    await syncFeeds();
    expect(indexers.findFeedMatches).not.toHaveBeenCalled();

    // Two quality profiles wait for the second episode, one for the third,
    // and none for the fourth once its request is gone
    await selectQualityProfile(2, UHD, otherUserId);
    await selectQualityProfile(3);
    await selectQualityProfile(4);
    await requestEpisodes([2, 3, 4]);
    await requestEpisodes([2], otherUserId);
    await drain();
    await request(() =>
      requests.setEpisodeRequests({
        userId,
        tmdbId: SERIES,
        episodes: [{ season: 1, episode: 4 }],
        requested: false,
      }),
    );
    await drain();
    expect(await qualityProfileReleases()).toHaveLength(4);

    // Nothing new in the feeds
    await syncFeeds();
    const { qualityProfileId: _, ...episode2 } = qualityProfileTarget(2);
    const [targets] = indexers.findFeedMatches.mock.calls[0];
    expect(targets).toHaveLength(2);
    expect(targets).toEqual(
      expect.arrayContaining([episode2, { ...episode2, episode: 3 }]),
    );
    expect(await queued('requests.selectRelease')).toEqual([]);

    // A release of the second episode: searched for by both, and logged once
    inFeeds = [2, 4];
    accepted.set(key(HD, 1, 2), [EPISODE_2]);
    await syncFeeds();
    expect(await queued('requests.selectRelease')).toEqual([
      qualityProfileTarget(2),
      qualityProfileTarget(2, UHD),
    ]);
    expect(await logged()).toEqual([
      [
        'feed.matched',
        '"Show.S01E02.1080p" in the feed of Feed is a release of S1E2 of series 100',
      ],
    ]);

    // The search is the one that selects, as for any other reason to look again
    await drain();
    expect(await sourceOf(2)).toMatchObject({
      release: { infoHash: EPISODE_2.infoHash },
    });
    expect(await sourceOf(2, otherUserId)).toBeUndefined();
  });

  it('selects a season pack for the quality profile of a season, for its requests without a source of their own', async () => {
    accepted.set(key(HD, 1, 0), [PACK]);
    accepted.set(key(UHD, 1, 2), [EPISODE_2]);
    await selectQualityProfile(0);
    await selectQualityProfile(2, UHD);
    await requestEpisodes([1, 2, 3]);

    // One search for the season, however many of its requests wait
    expect(await queued('requests.selectRelease')).toEqual([
      qualityProfileTarget(0),
      qualityProfileTarget(2, UHD),
    ]);

    await forgetJobs();
    await drain();
    expect(indexers.findRelease).toHaveBeenCalledTimes(2);
    expect(await qualityProfileReleases()).toMatchObject([
      { ...qualityProfileTarget(0), infoHash: PACK.infoHash },
      { ...qualityProfileTarget(2, UHD), infoHash: EPISODE_2.infoHash },
    ]);
    // The episodes of a season pack are named in it
    expect(await sourceOf(1)).toMatchObject({
      release: { infoHash: PACK.infoHash },
      forEpisode: false,
    });
    expect(await sourceOf(3)).toMatchObject({
      release: { infoHash: PACK.infoHash },
    });
    // An episode's own source wins over its season's
    expect(await sourceOf(2)).toMatchObject({
      release: { infoHash: EPISODE_2.infoHash },
      forEpisode: true,
    });
    expect(await reconciled()).toEqual([1, 2, 3]);

    // A request that comes later is resolved at once
    await forgetJobs();
    await requestEpisodes([4]);
    expect(await sourceOf(4)).toMatchObject({
      release: { infoHash: PACK.infoHash },
    });
    expect(await queued('requests.selectRelease')).toEqual([]);
  });

  it('waits for a better release until the wait of the quality profile ends, and looks again then', async () => {
    const waitUntil = new Date(Date.now() + 4 * HOUR);
    waits.set(key(HD, 1, 2), waitUntil);
    await selectQualityProfile(2);
    await requestEpisodes([2]);
    await drain();

    expect(await qualityProfileReleases()).toMatchObject([
      { infoHash: null, waitUntil },
    ]);
    expect(await sourceOf(2)).toBeUndefined();
    const [again] = await orm.em.fork().find(Job, {
      type: 'requests.selectRelease',
      status: JobStatus.Queued,
    });
    expect(again).toMatchObject({
      payload: qualityProfileTarget(2),
      runAt: waitUntil,
    });

    // The wait is over
    waits.clear();
    accepted.set(key(HD, 1, 2), [EPISODE_2_OTHER]);
    await orm.em
      .fork()
      .nativeUpdate(Job, { id: again.id }, { runAt: new Date() });
    await drain();
    expect(await qualityProfileReleases()).toMatchObject([
      { infoHash: EPISODE_2_OTHER.infoHash, waitUntil: null },
    ]);
  });

  it('shares what a quality profile selected between the users who have it for the target', async () => {
    accepted.set(key(HD, 1, 2), [EPISODE_2]);
    await selectQualityProfile(2);
    await selectQualityProfile(2, HD, otherUserId);
    await requestEpisodes([2]);
    await requestEpisodes([2], otherUserId);
    expect(await queued('requests.selectRelease')).toEqual([
      qualityProfileTarget(2),
    ]);

    await forgetJobs();
    const emit = vi.spyOn(events, 'emit');
    await drain();
    expect(indexers.findRelease).toHaveBeenCalledTimes(1);
    expect(await qualityProfileReleases()).toHaveLength(1);
    expect(await sourceOf(2)).toMatchObject({
      release: { infoHash: EPISODE_2.infoHash },
    });
    expect(await sourceOf(2, otherUserId)).toMatchObject({
      release: { infoHash: EPISODE_2.infoHash },
    });
    expect(await reconciled()).toEqual([2]);
    expect(await reconciled(otherUserId)).toEqual([2]);
    for (const told of [userId, otherUserId]) {
      expect(emit).toHaveBeenCalledWith({
        type: 'requests',
        userId: told,
        data: { mediaType: MediaType.Series, tmdbId: SERIES },
      });
    }
  });

  it('rejects the release a quality profile selected, for everyone, and has it select another', async () => {
    accepted.set(key(HD, 1, 2), [EPISODE_2, EPISODE_2_OTHER]);
    await selectQualityProfile(2);
    await selectQualityProfile(2, HD, otherUserId);
    await requestEpisodes([2]);
    await requestEpisodes([2], otherUserId);

    // Nothing is selected yet, so there is nothing to reject
    await expect(reject(2)).rejects.toThrow(BadRequestException);
    await drain();
    // Only a quality profile source of the target itself has a release to reject
    await expect(reject(0)).rejects.toThrow(BadRequestException);

    await forgetJobs();
    await reject(2, otherUserId);
    expect(await qualityProfileReleases()).toMatchObject([
      {
        infoHash: null,
        title: null,
        magnetUrl: null,
        rejectedInfoHashes: [EPISODE_2.infoHash],
      },
    ]);
    // The requests of both users wait again, and let go of the torrent
    expect(await sourceOf(2)).toBeUndefined();
    expect(await reconciled()).toEqual([2]);
    expect(await reconciled(otherUserId)).toEqual([2]);
    expect(await queued('requests.selectRelease')).toEqual([
      qualityProfileTarget(2),
    ]);

    await forgetJobs();
    await drain();
    expect(indexers.findRelease).toHaveBeenLastCalledWith(
      HD,
      expect.objectContaining({ season: 1, episode: 2 }),
      [EPISODE_2.infoHash],
    );
    expect(await sourceOf(2)).toMatchObject({
      release: { infoHash: EPISODE_2_OTHER.infoHash },
    });
    expect(await reconciled(otherUserId)).toEqual([2]);

    // With every accepted release rejected, the requests wait
    await reject(2);
    await drain();
    expect(await qualityProfileReleases()).toMatchObject([
      {
        infoHash: null,
        rejectedInfoHashes: [EPISODE_2.infoHash, EPISODE_2_OTHER.infoHash],
      },
    ]);
    expect((await logged()).map(([type]) => type)).toEqual([
      'release.selected',
      'release.rejected',
      'release.selected',
      'release.rejected',
    ]);
  });

  it('requests the next episodes that have a quality profile as the user watches, before a release is out', async () => {
    await selectQualityProfile(1);
    await selectQualityProfile(2);
    await request(() =>
      requests.setRule(
        { userId, mediaType: MediaType.Series, tmdbId: SERIES },
        {
          keepNext: 3,
          keepWatched: null,
          keepWatchedHours: null,
          upcomingQualityProfileId: null,
        },
      ),
    );

    // The third episode has no source
    expect((await rows()).map((r) => r.episode)).toEqual([1, 2]);
    expect(await queued('requests.selectRelease')).toEqual([
      qualityProfileTarget(1),
      qualityProfileTarget(2),
    ]);
  });

  it('selects a release for the quality profile of a movie', async () => {
    accepted.set(key(HD, 0, 0), [FILM]);
    // Selecting a source for a movie requests it
    await request(() => requestSources.selectQualityProfile(movieTarget(), HD));
    await drain();

    const { intent } = await request(() =>
      requests.describeMovieIntent(userId, MOVIE),
    );
    expect(intent.source).toMatchObject({
      qualityProfileId: HD,
      qualityProfileRelease: {
        release: {
          infoHash: FILM.infoHash,
          title: FILM.title,
          indexer: 'test',
          size: 1000,
        },
        rejectedInfoHashes: [],
      },
    });
    expect(await logged()).toEqual([
      [
        'release.selected',
        '"Movie.2021.1080p" was selected for movie 200, of 1 releases, 1 of them accepted',
      ],
    ]);
  });

  it('serves the quality profile of a source with what it selected so far', async () => {
    const sources = async () =>
      (await request(() => requests.describeSeriesIntent(userId, SERIES)))
        .intent.sources;
    await request(() => requestSources.selectRelease(target(0), PACK.id));
    await selectQualityProfile(2);
    await requestEpisodes([2]);

    // Not searched for yet
    expect(await sources()).toEqual([
      {
        season: 1,
        episode: 0,
        release: {
          infoHash: PACK.infoHash,
          title: PACK.title,
          indexer: 'test',
          size: 1000,
        },
      },
      { season: 1, episode: 2, qualityProfileId: HD },
    ]);

    waits.set(key(HD, 1, 2), new Date(Date.now() + HOUR));
    await drain();
    expect((await sources())[1]).toEqual({
      season: 1,
      episode: 2,
      qualityProfileId: HD,
      qualityProfileRelease: {
        searchedAt: expect.any(Date),
        waitUntil: waits.get(key(HD, 1, 2)),
        rejectedInfoHashes: [],
      },
    });
  });

  it('forgets a quality profile that was deleted: its sources and what it selected', async () => {
    accepted.set(key(HD, 1, 2), [EPISODE_2]);
    accepted.set(key(UHD, 1, 3), [EPISODE_2_OTHER]);
    await request(() => requestSources.selectRelease(target(0), PACK.id));
    await selectQualityProfile(2);
    await selectQualityProfile(3, UHD);
    await requestEpisodes([1, 2, 3]);
    await drain();
    const forget = async (qualityProfileId: string) => {
      await jobs.enqueue(orm.em.fork(), 'requests.forgetQualityProfile', {
        qualityProfileId,
      });
      await drain();
    };

    qualityProfiles = qualityProfiles.filter(({ id }) => id !== HD);
    await forgetJobs();
    await forget(HD);
    expect(await orm.em.fork().find(RequestSource, {})).toMatchObject([
      { episode: 0, kind: 'torrent' },
      { episode: 3, kind: 'quality-profile', qualityProfileId: UHD },
    ]);
    expect(await qualityProfileReleases()).toMatchObject([
      { qualityProfileId: UHD },
    ]);
    // The episode falls back to the source of its season
    expect(await sourceOf(2)).toMatchObject({
      release: { infoHash: PACK.infoHash },
      forEpisode: false,
    });
    expect(await sourceOf(3)).toMatchObject({
      release: { infoHash: EPISODE_2_OTHER.infoHash },
    });
    expect(await reconciled()).toEqual([1, 2, 3]);
  });

  it('writes nothing for a quality profile that is deleted during its search', async () => {
    await selectQualityProfile(2);
    await requestEpisodes([2]);
    indexers.findRelease.mockImplementationOnce(async () => {
      // Its job has another lock key than the search, so the two overlap
      await releaseSelection['forgetQualityProfile'](HD);

      return {
        release: resolved(EPISODE_2),
        found: 1,
        accepted: 1,
        unresolved: 0,
      };
    });
    await drain();

    expect(indexers.findRelease).toHaveBeenCalledTimes(1);
    expect(await qualityProfileReleases()).toEqual([]);
    expect(await logged()).toEqual([]);
  });
});
