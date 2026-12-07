import { EntityManager } from '@mikro-orm/sqlite';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  EpisodeRefDto,
  toEpisodeKey,
  MediaType,
  Pair,
  pairKey,
  uniquePairs,
} from '../common/common.dto.js';
import { Transaction, transactional } from '../common/transaction.utils.js';
import { EventsService } from '../events/events.service.js';
import { IndexersService } from '../indexers/indexers.service.js';
import { QualityProfileTarget } from '../jobs/job-types.js';
import { JobsService } from '../jobs/jobs.service.js';
import { MetadataService } from '../metadata/metadata.service.js';
import { hasEpisode } from '../metadata/metadata.utils.js';
import { episodesInWatchOrder } from '../user-data/next-episode.js';
import { PlayState } from '../user-data/play-state.entity.js';
import { QualityProfileRelease } from './quality-profile-release.entity.js';
import { RequestSource } from './request-source.entity.js';
import { RequestRule } from './request-rule.entity.js';
import { MediaRequest } from './request.entity.js';
import {
  MediaRequestDto,
  MovieIntentDto,
  RequestRuleDto,
  RequestSourceDto,
  SeriesIntentDto,
} from './requests.dto.js';
import {
  findQualityProfileReleases,
  findSourceInEffect,
  isActive,
  isAfter,
  pairOf,
  qualityProfileTargetOf,
  ResolvedSource,
  toQualityProfileReleaseLookup,
  toResolvedSource,
  writeSource,
} from './requests.utils.js';
import {
  EpisodeRuleEffect,
  getRuleEffects,
  RuleEffect,
} from './rule-effects.js';

/** A request and where its user wants its file from, when they picked one */
export type RequestWithSource = MediaRequest & { source?: ResolvedSource };

/** A file of an episode or a movie in the library that an admin requests for a user */
export interface FileToRequest {
  id: string;
  mediaType: MediaType;
  tmdbId: string;
  season: number;
  episode: number;
  lastEpisode: number;
}

/** An episode or a movie to request, with the file it is to have */
type FileRequest = EpisodeRefDto & { file: FileToRequest };

/** The rule of a user for a title as it is written, with nothing set when there is to be no row */
type RuleRow = Pair &
  Pick<
    RequestRule,
    | 'keepNext'
    | 'keepWatched'
    | 'keepWatchedHours'
    | 'upcomingQualityProfileId'
    | 'upcomingAfterSeason'
    | 'upcomingAfterEpisode'
  >;

/**
 * A source as the clients get it: the release as it was picked, the id of
 * the file, or the quality profile with what it selected so far
 */
const toRequestSourceDto = (
  source: RequestSource,
  qualityProfileRelease?: QualityProfileRelease,
): RequestSourceDto => {
  const resolved = toResolvedSource(source, qualityProfileRelease);
  if (resolved?.kind === 'file') return { mediaFileId: resolved.mediaFileId };

  const release = resolved && {
    infoHash: resolved.release.infoHash,
    title: resolved.release.title,
    indexer: resolved.release.indexer,
    size: resolved.release.size,
  };
  if (source.kind !== 'quality-profile') return release ? { release } : {};

  return {
    qualityProfileId: source.qualityProfileId,
    qualityProfileRelease: qualityProfileRelease && {
      release,
      searchedAt: qualityProfileRelease.searchedAt ?? undefined,
      waitUntil: qualityProfileRelease.waitUntil ?? undefined,
      rejectedInfoHashes: qualityProfileRelease.rejectedInfoHashes,
    },
  };
};

/**
 * What users want on disk. A request is made by its user, or by the rule of
 * the user for the title, whose download ahead requests the next episodes
 * as the user watches and whose keep settings delete the requests of the
 * episodes they have watched. Every change of a request, or of what its
 * source is, has the fulfilment look at the request again, through the job
 * `requests.reconcileBinding`, has the release selection select a release
 * for it when its source is a quality profile that has selected none,
 * through the job `requests.selectRelease`, and tells the clients of the
 * user that their requests of the title changed. This is the intent: it
 * knows nothing of how a release is selected or a request fulfilled, and
 * imports nothing of the two, which read it; the fulfilment serves the
 * documents of the title pages on top of it (`StatusService`).
 *
 * The writers of this module apply the rule in their transaction. The
 * play states are written by user-data, which knows nothing of requests
 * and enqueues `requests.reconcileRequests` when a watched flag changed.
 *
 * Applying the rule of a series also gives the episodes that TMDB added a
 * source, when the rule has an upcoming quality profile: the one thing
 * that selects a source without the user doing it then.
 */
@Injectable()
export class RequestsService implements OnModuleInit {
  private readonly logger = new Logger(RequestsService.name);

  constructor(
    private readonly em: EntityManager,
    private readonly metadataService: MetadataService,
    private readonly indexersService: IndexersService,
    private readonly jobs: JobsService,
    private readonly events: EventsService,
  ) {}

  onModuleInit() {
    this.jobs.define('requests.reconcileRequests', {
      retry: true,
      run: ({ userId, mediaType, tmdbId }) =>
        transactional(this.em, (tx) =>
          this.reconcileRequests(tx, { userId, mediaType, tmdbId }),
        ),
    });
  }

  /**
   * Applies the rule of a user for a title to their requests, after a
   * change of anything it goes by, the requests, the rule, the sources or
   * the play states of the pair, in the caller's transaction: the episodes
   * that TMDB added get the upcoming quality profile as their source
   * (`stampUpcomingEpisodes`), then the requests download ahead is to make
   * are made, and the ones the keep settings do not keep are deleted,
   * unless they are pinned (`getRuleEffects`). The fulfilment looks at the
   * requests that are made or deleted.
   *
   * Every writer of the requests, the rule or the sources of the pair
   * calls this, and the job of a changed watched flag, so this is where
   * the clients of the user are told that their requests of the title
   * changed, whether or not the rule changed anything.
   */
  async reconcileRequests(tx: Transaction, pair: Pair): Promise<void> {
    const { userId, mediaType, tmdbId } = pair;
    this.events.emit({ type: 'requests', userId, data: { mediaType, tmdbId } });

    await this.stampUpcomingEpisodes(tx, pair);
    const effects = await this.findRuleEffects(tx, pair);
    if (!effects.length) return;

    const requests = await tx.find(MediaRequest, { userId, mediaType, tmdbId });
    const requestOf = ({ season, episode }: EpisodeRefDto) =>
      requests.find((r) => r.season === season && r.episode === episode);

    const deleted = effects.flatMap((episode) => {
      const request = requestOf(episode);
      const isDeleted = episode.effect === RuleEffect.Deleted;

      return isDeleted && request && !request.pinned ? [request.id] : [];
    });
    if (deleted.length) {
      await tx.nativeDelete(MediaRequest, { id: { $in: deleted } });
      await this.reconcileBindingsLater(tx, deleted);
    }

    await this.insertRequests(
      tx,
      pair,
      effects.filter((episode) => episode.effect === RuleEffect.Requested),
    );
  }

  /**
   * An hours limit expires with time, a series gets episodes, and whatever
   * a writer missed is right by the morning: before the cleanup hour. Every
   * pair with a rule is its own transaction, as it is for the writers.
   *
   * With `refresh`, the document of each series is fetched again first
   * when it is stale, so that an episode TMDB added is requested, and gets
   * the upcoming quality profile, in this run. A fetch that fails is
   * logged, and the pair is reconciled with the document that is cached.
   */
  async reconcileAllRequests(
    options: { refresh?: boolean } = {},
  ): Promise<void> {
    const rules = await this.em.find(
      RequestRule,
      {},
      { fields: ['userId', 'mediaType', 'tmdbId'] },
    );

    for (const { userId, mediaType, tmdbId } of rules) {
      if (options.refresh && mediaType === MediaType.Series) {
        await this.metadataService
          .getSeriesByTmdbId(tmdbId, true)
          .catch((error: Error) =>
            this.logger.warn(
              `Could not refresh series ${tmdbId}: ${error.message}`,
            ),
          );
      }
      await transactional(this.em, (tx) =>
        this.reconcileRequests(tx, { userId, mediaType, tmdbId }),
      );
    }
  }

  /**
   * Gives the episodes of a series that TMDB added a source: with an
   * upcoming quality profile on the rule of the pair, every episode of the
   * cached document that comes after the marker in watch order gets the
   * quality profile as its source, unless it has a source of its own, and
   * the marker moves to the last of them. An episode is stamped once: one
   * the user unselects stays without, and one TMDB inserts before the
   * marker is never looked at. By the list of episodes alone, never by air
   * dates. The fulfilment looks at the requests of the stamped episodes.
   */
  private async stampUpcomingEpisodes(
    tx: Transaction,
    { userId, mediaType, tmdbId }: Pair,
  ): Promise<void> {
    if (mediaType !== MediaType.Series) return;

    const pair = { userId, mediaType, tmdbId };
    const rule = await tx.findOne(RequestRule, pair);
    if (!rule?.upcomingQualityProfileId) return;

    const series = await this.metadataService.findCachedSeries(tx, pair.tmdbId);
    const marker = {
      season: rule.upcomingAfterSeason ?? 0,
      episode: rule.upcomingAfterEpisode ?? 0,
    };
    const added = series
      ? episodesInWatchOrder(series.tmdbSeries).filter((episode) =>
          isAfter(episode, marker),
        )
      : [];
    if (!added.length) return;

    const sources = await this.findSources(tx, pair);
    const stamped = added.filter(
      ({ season, episode }) =>
        !sources.some((s) => s.season === season && s.episode === episode),
    );
    for (const { season, episode } of stamped) {
      await writeSource(tx, {
        ...pair,
        season,
        episode,
        kind: 'quality-profile',
        qualityProfileId: rule.upcomingQualityProfileId,
      });
    }
    const last = added[added.length - 1];
    await tx.nativeUpdate(
      RequestRule,
      { id: rule.id },
      { upcomingAfterSeason: last.season, upcomingAfterEpisode: last.episode },
    );

    if (!stamped.length) return;
    const requests = await tx.find(
      MediaRequest,
      {
        ...pair,
        $or: stamped.map(({ season, episode }) => ({ season, episode })),
      },
      { fields: ['id'] },
    );
    await this.reconcileBindingsLater(
      tx,
      requests.map((request) => request.id),
    );
  }

  /**
   * Tells the fulfilment that requests changed, in the caller's
   * transaction, and the release selection of the ones that wait for their
   * quality profile to select a release
   */
  async reconcileBindingsLater(tx: Transaction, ids: string[]): Promise<void> {
    for (const requestId of new Set(ids)) {
      await this.jobs.enqueue(tx, 'requests.reconcileBinding', { requestId });
    }
    await this.selectReleasesLater(tx, ids);
  }

  /**
   * Has a release selected for the requests, of the ones given that exist,
   * whose source is a quality profile source that is not resolved: for the
   * target of the source, once however many requests resolve through it
   */
  private async selectReleasesLater(
    tx: Transaction,
    ids: string[],
  ): Promise<void> {
    if (!ids.length) return;

    const requests = await tx.find(MediaRequest, { id: { $in: ids } });
    for (const pair of uniquePairs(requests.map(pairOf))) {
      const sources = await this.findSources(tx, pair);
      const releaseOf = await findQualityProfileReleases(tx, pair, sources);

      for (const request of requests) {
        if (pairKey(request) !== pairKey(pair)) continue;

        const source = findSourceInEffect(sources, request);
        const isWaiting =
          source?.kind === 'quality-profile' &&
          !toResolvedSource(source, releaseOf(source));
        if (isWaiting) {
          await this.jobs.enqueue(
            tx,
            'requests.selectRelease',
            qualityProfileTargetOf(source),
          );
        }
      }
    }
  }

  /**
   * A request with the source its user selected for it, resolved, with the
   * .torrent file of its release: for the fulfilment
   */
  async readRequestWithSource(
    em: EntityManager,
    id: string,
  ): Promise<RequestWithSource | undefined> {
    const request = await em.findOne(MediaRequest, { id });
    if (!request) return undefined;

    const sources = await em.find(
      RequestSource,
      {
        ...pairOf(request),
        season: request.season,
        episode: { $in: [request.episode, 0] },
      },
      { populate: ['torrentFile'] },
    );
    const source = findSourceInEffect(sources, request);
    const qualityProfileRelease =
      source?.kind === 'quality-profile'
        ? await em.findOne(
            QualityProfileRelease,
            qualityProfileTargetOf(source),
            { populate: ['torrentFile'] },
          )
        : null;

    return {
      ...request,
      source:
        source && toResolvedSource(source, qualityProfileRelease ?? undefined),
    };
  }

  /**
   * The requests that resolve through the quality profile release of a
   * target, of every user: those whose source in effect is a source of the
   * quality profile for exactly the target. For a season these are the
   * requests of the season whose episode has no source of its own.
   */
  async findRequestsResolvingThrough(
    em: EntityManager,
    target: QualityProfileTarget,
  ): Promise<MediaRequest[]> {
    const { qualityProfileId, mediaType, tmdbId, season, episode } = target;
    const sources = await em.find(
      RequestSource,
      {
        kind: 'quality-profile',
        qualityProfileId,
        mediaType,
        tmdbId,
        season,
        episode,
      },
      { fields: ['userId'] },
    );
    if (!sources.length) return [];

    const ofUsers = {
      userId: { $in: sources.map((source) => source.userId) },
      mediaType,
      tmdbId,
      season,
    };
    const isSeason = mediaType === MediaType.Series && episode === 0;
    if (!isSeason) return em.find(MediaRequest, { ...ofUsers, episode });

    const requests = await em.find(MediaRequest, ofUsers);
    const ownSources = await em.find(
      RequestSource,
      { ...ofUsers, episode: { $ne: 0 } },
      { fields: ['userId', 'episode'] },
    );
    const hasOwnSource = new Set(
      ownSources.map((source) => `${source.userId}:${source.episode}`),
    );

    return requests.filter(
      (request) => !hasOwnSource.has(`${request.userId}:${request.episode}`),
    );
  }

  /**
   * The requests of a user for a title with their sources, in season and
   * episode order, without the .torrent files: for reconciling them and for
   * what the status says of them. The fulfilment reads the one it acts on
   * with readRequestWithSource.
   */
  async findRequestsWithSources(
    em: EntityManager,
    { userId, mediaType, tmdbId }: Pair,
  ): Promise<RequestWithSource[]> {
    const requests = await em.find(
      MediaRequest,
      { userId, mediaType, tmdbId },
      { orderBy: { season: 'asc', episode: 'asc' } },
    );
    const pair = { userId, mediaType, tmdbId };
    const sources = await this.findSources(em, pair);
    const releaseOf = await findQualityProfileReleases(em, pair, sources);

    return requests.map((request) => {
      const source = findSourceInEffect(sources, request);

      return {
        ...request,
        source: source && toResolvedSource(source, releaseOf(source)),
      };
    });
  }

  /** The pairs of requests, each once: for telling the users of the requests that something of theirs changed */
  async findPairsOfRequests(em: EntityManager, ids: string[]): Promise<Pair[]> {
    if (!ids.length) return [];

    const requests = await em.find(
      MediaRequest,
      { id: { $in: ids } },
      { fields: ['userId', 'mediaType', 'tmdbId'] },
    );

    return uniquePairs(requests.map(pairOf));
  }

  /** The ids of the requests of a user: for what the storage says they take */
  async findRequestIds(em: EntityManager, userId: string): Promise<string[]> {
    const requests = await em.find(
      MediaRequest,
      { userId },
      { fields: ['id'] },
    );

    return requests.map((request) => request.id);
  }

  /**
   * Every request with whether it is active, in user, title and episode
   * order: for the sweep of the fulfilment, which looks at the active ones
   * that have nothing
   */
  async findRequestActivity(
    em: EntityManager,
  ): Promise<{ id: string; active: boolean }[]> {
    const requests = await em.find(
      MediaRequest,
      {},
      {
        orderBy: {
          userId: 'asc',
          mediaType: 'asc',
          tmdbId: 'asc',
          season: 'asc',
          episode: 'asc',
        },
      },
    );
    // Without the .torrent files, which are lazy
    const sourcesByPairKey = new Map<string, RequestSource[]>();
    for (const source of await em.find(RequestSource, {})) {
      const key = pairKey(source);
      sourcesByPairKey.set(key, [...(sourcesByPairKey.get(key) ?? []), source]);
    }
    const releaseOf = toQualityProfileReleaseLookup(
      await em.find(QualityProfileRelease, {}),
    );

    return requests.map((request) => {
      const source = findSourceInEffect(
        sourcesByPairKey.get(pairKey(request)) ?? [],
        request,
      );

      return {
        id: request.id,
        active: isActive({
          approved: request.approved,
          source: source && toResolvedSource(source, releaseOf(source)),
        }),
      };
    });
  }

  /** The request of a user for a movie with the rule and the source it is fulfilled by: the document of the movie page without how the request is fulfilled, which the status adds */
  async describeMovieIntent(
    userId: string,
    tmdbId: string,
  ): Promise<MovieIntentDto> {
    const pair = { userId, mediaType: MediaType.Movie, tmdbId };
    const {
      requests: [request],
      sources: [source],
    } = await this.readRequestDtos(pair);
    const rule = await this.findRule(pair);
    const releaseOf = await findQualityProfileReleases(
      this.em,
      pair,
      source ? [source] : [],
    );

    return {
      request,
      rule: { keepWatchedHours: rule?.keepWatchedHours ?? null },
      source: source && toRequestSourceDto(source, releaseOf(source)),
    };
  }

  /** The requests of a user for a series with the rule and the sources they are fulfilled by: the document of the series page without how the requests are fulfilled, which the status adds */
  async describeSeriesIntent(
    userId: string,
    tmdbId: string,
  ): Promise<SeriesIntentDto> {
    const pair = { userId, mediaType: MediaType.Series, tmdbId };
    const { requests, sources } = await this.readRequestDtos(pair);
    const rule = await this.findRule(pair);
    const releaseOf = await findQualityProfileReleases(this.em, pair, sources);

    return {
      requests,
      rule: {
        keepNext: rule?.keepNext ?? null,
        keepWatched: rule?.keepWatched ?? null,
        keepWatchedHours: rule?.keepWatchedHours ?? null,
        upcomingQualityProfileId: rule?.upcomingQualityProfileId ?? null,
      },
      ...(rule?.upcomingQualityProfileId && {
        upcomingAfter: {
          season: rule.upcomingAfterSeason ?? 0,
          episode: rule.upcomingAfterEpisode ?? 0,
        },
      }),
      ruleEffects: await this.findRuleEffects(this.em, pair),
      sources: sources.map((source) => ({
        season: source.season,
        episode: source.episode,
        ...toRequestSourceDto(source, releaseOf(source)),
      })),
    };
  }

  async createMovieRequest(
    userId: string,
    tmdbId: string,
  ): Promise<MediaRequestDto> {
    await this.assertMovieExists(tmdbId);
    const pair = { userId, mediaType: MediaType.Movie, tmdbId };

    await transactional(this.em, async (tx) => {
      await this.insertRequests(tx, pair, [{ season: 0, episode: 0 }]);
      await this.reconcileRequests(tx, pair);
    });

    const {
      requests: [request],
    } = await this.readRequestDtos(pair);

    return request;
  }

  /**
   * Requests a movie for a user in the caller's transaction, when it is not
   * requested: selecting a source for a movie is requesting it. The caller
   * applies the rule of the pair
   */
  requestMovie(tx: Transaction, pair: Pair): Promise<void> {
    return this.insertRequests(tx, pair, [{ season: 0, episode: 0 }]);
  }

  deleteMovieRequest(userId: string, tmdbId: string): Promise<number> {
    return transactional(this.em, (tx) =>
      this.deleteWhere(tx, { userId, tmdbId, mediaType: MediaType.Movie }),
    );
  }

  /**
   * Requests the episodes or deletes their requests. With `pinned`, the
   * requests of the episodes, new and old, are pinned or unpinned; without
   * it they stay as they are. The rule of the user is applied to what this
   * leaves: a request the keep settings delete is gone at once unless it is
   * pinned, and a request download ahead makes is made again.
   */
  async setEpisodeRequests(options: {
    userId: string;
    tmdbId: string;
    episodes: EpisodeRefDto[];
    requested: boolean;
    pinned?: boolean;
  }): Promise<MediaRequestDto[]> {
    const { userId, tmdbId, episodes, requested, pinned } = options;
    const pair = { userId, mediaType: MediaType.Series, tmdbId };

    const series = await this.assertSeriesExists(tmdbId);

    const unknown = episodes.find(
      (e) => !hasEpisode(series.tmdbSeries, e.season, e.episode),
    );
    if (unknown) {
      throw new BadRequestException(
        `Season ${unknown.season} episode ${unknown.episode} does not exist`,
      );
    }

    if (episodes.length) {
      const ofEpisodes = {
        ...pair,
        $or: episodes.map(({ season, episode }) => ({ season, episode })),
      };
      await transactional(this.em, async (tx) => {
        if (requested) {
          await this.insertRequests(tx, pair, episodes);
          if (pinned !== undefined) {
            await tx.nativeUpdate(
              MediaRequest,
              { ...ofEpisodes, pinned: !pinned },
              { pinned, updatedAt: new Date() },
            );
          }
          await this.reconcileRequests(tx, pair);
        } else {
          await this.deleteWhere(tx, ofEpisodes);
        }
      });
    }

    const { requests } = await this.readRequestDtos(pair);

    return requests;
  }

  /**
   * Sets the limits of the rule of a user for a title, and for a series its
   * upcoming quality profile. Selecting one where there was none puts the
   * marker at the last episode TMDB lists now, so that only the episodes it
   * adds from here on get the quality profile; selecting another leaves the
   * marker where it is, and none clears it.
   */
  async setRule(pair: Pair, rule: RequestRuleDto): Promise<RequestRuleDto> {
    const { keepNext, keepWatched, keepWatchedHours } = rule;
    const { upcomingQualityProfileId } = rule;
    const isSeries = pair.mediaType === MediaType.Series;
    if (!isSeries && upcomingQualityProfileId !== null) {
      throw new BadRequestException(
        'Only a series has an upcoming quality profile',
      );
    }
    if (upcomingQualityProfileId !== null) {
      const qualityProfiles = await this.indexersService.getQualityProfiles();
      if (!qualityProfiles.some(({ id }) => id === upcomingQualityProfileId)) {
        throw new NotFoundException('Quality profile not found');
      }
    }

    const series = isSeries
      ? await this.assertSeriesExists(pair.tmdbId)
      : undefined;
    if (!isSeries) await this.assertMovieExists(pair.tmdbId);
    const lastEpisode = series && episodesInWatchOrder(series.tmdbSeries).pop();

    const { userId, mediaType, tmdbId } = pair;
    await transactional(this.em, async (tx) => {
      const current = await tx.findOne(RequestRule, {
        userId,
        mediaType,
        tmdbId,
      });
      const keepsMarker =
        upcomingQualityProfileId !== null &&
        current?.upcomingQualityProfileId != null;

      await this.writeRule(tx, {
        userId,
        mediaType,
        tmdbId,
        keepNext,
        keepWatched,
        keepWatchedHours,
        upcomingQualityProfileId,
        upcomingAfterSeason:
          upcomingQualityProfileId === null
            ? null
            : keepsMarker
              ? current.upcomingAfterSeason
              : (lastEpisode?.season ?? 0),
        upcomingAfterEpisode:
          upcomingQualityProfileId === null
            ? null
            : keepsMarker
              ? current.upcomingAfterEpisode
              : (lastEpisode?.episode ?? 0),
      });
      await this.reconcileRequests(tx, pair);
    });

    return {
      keepNext,
      keepWatched,
      keepWatchedHours,
      upcomingQualityProfileId,
    };
  }

  /**
   * Requests the episodes and the movies of files in the library for a user
   * and makes the files what the requests have, which is how an admin keeps
   * files: the files are there, nothing downloads.
   * Of several files of an episode or a movie, the first gets the request.
   * Files of episodes the series does not have, and of movies that are not
   * known, are skipped.
   */
  async requestFiles(
    userId: string,
    files: FileToRequest[],
  ): Promise<{ requests: number; skipped: number }> {
    const result = { requests: 0, skipped: 0 };
    const byTitle = new Map<string, FileToRequest[]>();
    for (const file of files) {
      const key = pairKey({ userId, ...file });
      byTitle.set(key, [...(byTitle.get(key) ?? []), file]);
    }

    for (const titleFiles of byTitle.values()) {
      const { mediaType, tmdbId } = titleFiles[0];
      const { fileRequests, skipped } = await this.getFileRequests(titleFiles);
      result.skipped += skipped;
      if (!fileRequests.length) continue;

      result.requests += await transactional(this.em, (tx) =>
        this.writeFileRequests(tx, { userId, mediaType, tmdbId }, fileRequests),
      );
    }

    return result;
  }

  /** Deletes requests by id in the caller's transaction, as deleteWhere does */
  deleteRequests(tx: Transaction, ids: string[]): Promise<number> {
    return this.deleteWhere(tx, { id: { $in: ids } });
  }

  /**
   * Deletes the sources of every user that are a quality profile, which is
   * gone, in the caller's transaction, and clears it from the rules whose
   * upcoming quality profile it is. An episode falls back to the source of
   * its season: the rule of every pair that had one is applied, and the
   * fulfilment looks at the requests of the pair.
   */
  async forgetQualityProfile(
    tx: Transaction,
    qualityProfileId: string,
  ): Promise<void> {
    const ofQualityProfile = {
      kind: 'quality-profile' as const,
      qualityProfileId,
    };
    const sources = await tx.find(RequestSource, ofQualityProfile, {
      fields: ['userId', 'mediaType', 'tmdbId'],
    });
    await tx.nativeDelete(RequestSource, ofQualityProfile);
    await this.clearUpcomingQualityProfile(tx, qualityProfileId);

    for (const pair of uniquePairs(sources.map(pairOf))) {
      await this.reconcileRequests(tx, pair);
      const requests = await tx.find(MediaRequest, pair, { fields: ['id'] });
      await this.reconcileBindingsLater(
        tx,
        requests.map((request) => request.id),
      );
    }
  }

  private async assertMovieExists(tmdbId: string): Promise<void> {
    const movie = await this.metadataService.getMovieByTmdbId(tmdbId);
    if (!movie) throw new NotFoundException('Movie not found');
  }

  private async assertSeriesExists(tmdbId: string) {
    const series = await this.metadataService.getSeriesByTmdbId(tmdbId);
    if (!series) throw new NotFoundException('Series not found');

    return series;
  }

  /** What the files of a title are to request, each with the first file of it, and how many of them the title does not have */
  private async getFileRequests(
    files: FileToRequest[],
  ): Promise<{ fileRequests: FileRequest[]; skipped: number }> {
    const { mediaType, tmdbId } = files[0];
    if (mediaType === MediaType.Movie) {
      const movie = await this.metadataService.getMovieByTmdbId(tmdbId);

      return movie
        ? {
            fileRequests: [{ season: 0, episode: 0, file: files[0] }],
            skipped: 0,
          }
        : { fileRequests: [], skipped: 1 };
    }

    const series = await this.metadataService.getSeriesByTmdbId(tmdbId);
    const fileRequests = new Map<string, FileRequest>();
    let skipped = 0;
    for (const file of files) {
      for (let episode = file.episode; episode <= file.lastEpisode; episode++) {
        const key = toEpisodeKey({ season: file.season, episode });
        if (fileRequests.has(key)) continue;
        if (!series || !hasEpisode(series.tmdbSeries, file.season, episode)) {
          skipped++;
          continue;
        }
        fileRequests.set(key, { season: file.season, episode, file });
      }
    }

    return { fileRequests: [...fileRequests.values()], skipped };
  }

  /** Requests the episodes or the movie and makes the files what they have; how many requests that is */
  private async writeFileRequests(
    tx: Transaction,
    pair: Pair,
    fileRequests: FileRequest[],
  ): Promise<number> {
    await this.insertRequests(tx, pair, fileRequests);
    const where = {
      ...pair,
      $or: fileRequests.map(({ season, episode }) => ({ season, episode })),
    };
    // The ones that were requested before are approved as well
    await tx.nativeUpdate(
      MediaRequest,
      { ...where, approved: false },
      { approved: true, updatedAt: new Date() },
    );
    const requests = await tx.find(MediaRequest, where, { fields: ['id'] });

    for (const { season, episode, file } of fileRequests) {
      await writeSource(tx, {
        ...pair,
        season,
        episode,
        kind: 'file',
        mediaFileId: file.id,
      });
    }

    await this.reconcileRequests(tx, pair);
    await this.reconcileBindingsLater(
      tx,
      requests.map((request) => request.id),
    );

    return requests.length;
  }

  /**
   * Requests the episodes of a title that have no request yet, approved,
   * and has the fulfilment look at the new requests. In a transaction, which
   * no other writer runs next to
   */
  private async insertRequests(
    tx: Transaction,
    pair: Pair,
    episodes: EpisodeRefDto[],
  ): Promise<void> {
    const { userId, mediaType, tmdbId } = pair;
    const existing = await tx.find(
      MediaRequest,
      { userId, mediaType, tmdbId },
      { fields: ['season', 'episode'] },
    );
    const now = new Date();
    const requests = episodes
      .filter(
        ({ season, episode }) =>
          !existing.some((r) => r.season === season && r.episode === episode),
      )
      .map(({ season, episode }) => ({
        id: randomUUID(),
        userId,
        mediaType,
        tmdbId,
        season,
        episode,
        approved: true,
        createdAt: now,
        updatedAt: now,
      }));
    if (!requests.length) return;

    await tx.createQueryBuilder(MediaRequest).insert(requests).execute();
    await this.reconcileBindingsLater(
      tx,
      requests.map((request) => request.id),
    );
  }

  /**
   * What the rule of a pair does with its requests now, for the episodes it
   * does something with. Nothing without a rule, and nothing for a series
   * whose document is not cached: the caller may be in a transaction, where
   * nothing is fetched
   */
  private async findRuleEffects(
    em: EntityManager,
    pair: Pair,
  ): Promise<EpisodeRuleEffect[]> {
    const { userId, mediaType, tmdbId } = pair;
    const ofTitle = { userId, mediaType, tmdbId };
    const rule = await em.findOne(RequestRule, ofTitle);
    if (!rule) return [];

    const series =
      mediaType === MediaType.Series
        ? await this.metadataService.findCachedSeries(em, tmdbId)
        : null;

    return getRuleEffects({
      rule,
      episodeRefs: series
        ? episodesInWatchOrder(series.tmdbSeries)
        : mediaType === MediaType.Movie
          ? [{ season: 0, episode: 0 }]
          : [],
      playStates: await em.find(PlayState, ofTitle),
      sources: await this.findSources(em, pair),
      now: new Date(),
    });
  }

  /**
   * Deletes the requests that match, has the fulfilment let go of what they
   * had, and reconciles the rest of their pairs
   */
  private async deleteWhere(
    tx: Transaction,
    where: Record<string, unknown>,
  ): Promise<number> {
    const requests = await tx.find(MediaRequest, where, {
      fields: ['id', 'userId', 'mediaType', 'tmdbId'],
    });
    if (!requests.length) return 0;

    const ids = requests.map((request) => request.id);
    await tx.nativeDelete(MediaRequest, { id: { $in: ids } });
    await this.reconcileBindingsLater(tx, ids);
    for (const pair of uniquePairs(requests.map(pairOf))) {
      await this.reconcileRequests(tx, pair);
    }

    return ids.length;
  }

  /** A rule row exists while it has a limit or an upcoming quality profile */
  private async writeRule(tx: Transaction, rule: RuleRow): Promise<void> {
    const { userId, mediaType, tmdbId, ...fields } = rule;
    const isEmpty =
      fields.keepNext === null &&
      fields.keepWatched === null &&
      fields.keepWatchedHours === null &&
      fields.upcomingQualityProfileId === null;
    if (isEmpty) {
      await tx.nativeDelete(RequestRule, { userId, mediaType, tmdbId });
      return;
    }

    await tx
      .createQueryBuilder(RequestRule)
      .insert({ id: randomUUID(), userId, mediaType, tmdbId, ...fields })
      .onConflict(['userId', 'mediaType', 'tmdbId'])
      .merge([
        'keepNext',
        'keepWatched',
        'keepWatchedHours',
        'upcomingQualityProfileId',
        'upcomingAfterSeason',
        'upcomingAfterEpisode',
      ])
      .execute();
  }

  /** Clears an upcoming quality profile that is gone from the rules, with its marker; a rule that had nothing else goes */
  private async clearUpcomingQualityProfile(
    tx: Transaction,
    qualityProfileId: string,
  ): Promise<void> {
    const rules = await tx.find(RequestRule, {
      upcomingQualityProfileId: qualityProfileId,
    });
    for (const rule of rules) {
      this.events.emit({
        type: 'requests',
        userId: rule.userId,
        data: { mediaType: rule.mediaType, tmdbId: rule.tmdbId },
      });
      await this.writeRule(tx, {
        userId: rule.userId,
        mediaType: rule.mediaType,
        tmdbId: rule.tmdbId,
        keepNext: rule.keepNext,
        keepWatched: rule.keepWatched,
        keepWatchedHours: rule.keepWatchedHours,
        upcomingQualityProfileId: null,
        upcomingAfterSeason: null,
        upcomingAfterEpisode: null,
      });
    }
  }

  private findRule({ userId, mediaType, tmdbId }: Pair) {
    return this.em.findOne(RequestRule, { userId, mediaType, tmdbId });
  }

  /** The sources of a user for a title, in season and episode order, without the .torrent files */
  private findSources(
    em: EntityManager,
    { userId, mediaType, tmdbId }: Pair,
  ): Promise<RequestSource[]> {
    return em.find(
      RequestSource,
      { userId, mediaType, tmdbId },
      { orderBy: { season: 'asc', episode: 'asc' } },
    );
  }

  /** The requests of a title as the clients get them, in episode order, with the sources they go by */
  private async readRequestDtos(
    pair: Pair,
  ): Promise<{ requests: MediaRequestDto[]; sources: RequestSource[] }> {
    const { userId, mediaType, tmdbId } = pair;
    const requests = await this.em.find(
      MediaRequest,
      { userId, mediaType, tmdbId },
      { orderBy: { season: 'asc', episode: 'asc' } },
    );
    const sources = await this.findSources(this.em, pair);

    return { requests, sources };
  }
}
