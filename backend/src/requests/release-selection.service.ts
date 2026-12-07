import { EntityManager } from '@mikro-orm/sqlite';
import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { MediaType, uniquePairs } from '../common/common.dto.js';
import { transactional } from '../common/transaction.utils.js';
import { EventsService } from '../events/events.service.js';
import {
  IndexersService,
  ReleaseTarget,
} from '../indexers/indexers.service.js';
import { QualityProfileTarget } from '../jobs/job-types.js';
import { JobsService } from '../jobs/jobs.service.js';
import { LogType } from '../server-log/log-entry.entity.js';
import { ServerLogService } from '../server-log/server-log.service.js';
import { QualityProfileRelease } from './quality-profile-release.entity.js';
import { RequestSource } from './request-source.entity.js';
import type { SelectionTarget } from './request-sources.service.js';
import type { MediaRequest } from './request.entity.js';
import { RequestsService } from './requests.service.js';
import { pairOf, qualityProfileTargetOf } from './requests.utils.js';

/** A season, an episode or a movie as the server log names it */
const describeTarget = ({
  mediaType,
  tmdbId,
  season,
  episode,
}: ReleaseTarget): string =>
  mediaType === MediaType.Movie
    ? `movie ${tmdbId}`
    : episode === 0
      ? `season ${season} of series ${tmdbId}`
      : `S${season}E${episode} of series ${tmdbId}`;

const releaseTargetKey = ({
  mediaType,
  tmdbId,
  season,
  episode,
}: ReleaseTarget): string => `${mediaType}:${tmdbId}:${season}:${episode}`;

/**
 * Selects the releases of the requests whose source is a quality profile:
 * the part of requests between the intent, which says that a request goes
 * by a quality profile, and the fulfilment, which gets a request the file
 * of a release and does not know who selected it. What a quality profile
 * selected for a target is a row of the server's (`QualityProfileRelease`),
 * shared by every user whose source is that quality profile for that
 * target, and this service is its only writer. The definitions of the
 * quality profiles, the search and the judging are indexers'.
 *
 * `requests.selectRelease` is the one path that writes a selected release:
 * the intent enqueues it when a request waits for its quality profile, and
 * it is enqueued again for what still waits when a quality profile is
 * saved, every night, when the wait for a better release ends, and when a
 * release of the target appears in the feed of an indexer. With a release
 * selected, the fulfilment looks at the requests that resolve through the
 * row; until then they wait.
 */
@Injectable()
export class ReleaseSelectionService implements OnModuleInit {
  constructor(
    private readonly em: EntityManager,
    private readonly jobs: JobsService,
    private readonly requestsService: RequestsService,
    private readonly indexersService: IndexersService,
    private readonly serverLog: ServerLogService,
    private readonly events: EventsService,
  ) {}

  onModuleInit() {
    this.jobs.define('requests.selectRelease', {
      concurrency: 2,
      retry: true,
      run: (target) => this.selectRelease(target),
    });
    this.jobs.define('requests.selectWaitingReleases', {
      run: ({ qualityProfileId }) =>
        this.selectWaitingReleases(qualityProfileId),
    });
    this.jobs.define('requests.forgetQualityProfile', {
      retry: true,
      run: ({ qualityProfileId }) =>
        this.forgetQualityProfile(qualityProfileId),
    });
  }

  /**
   * Has every quality profile release without a release looked at again,
   * of one quality profile or of all: the indexers may have something new,
   * or the quality profile may accept what it did not
   */
  selectWaitingReleases(qualityProfileId?: string): Promise<void> {
    return transactional(this.em, async (tx) => {
      const waiting = await tx.find(
        QualityProfileRelease,
        { infoHash: null, ...(qualityProfileId && { qualityProfileId }) },
        {
          fields: [
            'qualityProfileId',
            'mediaType',
            'tmdbId',
            'season',
            'episode',
          ],
        },
      );

      for (const row of waiting) {
        await this.jobs.enqueue(tx, 'requests.selectRelease', {
          qualityProfileId: row.qualityProfileId,
          mediaType: row.mediaType,
          tmdbId: row.tmdbId,
          season: row.season,
          episode: row.episode,
        });
      }
    });
  }

  /**
   * Looks at the feeds of the indexers for releases of what requests wait
   * for, and has the quality profiles that wait for a target with a new
   * release select again. A feed supplies no release: it says when to
   * search, and the search is the one of `requests.selectRelease`. Nothing
   * is fetched while no request waits.
   */
  async syncFeeds(): Promise<void> {
    const waiting = await this.findWaitingTargets();
    if (!waiting.length) return;

    // Each target once, whichever quality profiles wait for it
    const targets = new Map(
      waiting.map(({ mediaType, tmdbId, season, episode }) => {
        const target = { mediaType, tmdbId, season, episode };

        return [releaseTargetKey(target), target];
      }),
    );
    const matches = await this.indexersService.findFeedMatches([
      ...targets.values(),
    ]);
    if (!matches.length) return;

    const matched = new Set(
      matches.map(({ target }) => releaseTargetKey(target)),
    );
    await transactional(this.em, async (tx) => {
      for (const { target, title, indexer } of matches) {
        await this.serverLog.writeIn(
          tx,
          LogType.FeedMatched,
          `"${title}" in the feed of ${indexer} is a release of ${describeTarget(target)}`,
          { ...target, title, indexer },
        );
      }
      for (const target of waiting) {
        if (matched.has(releaseTargetKey(target))) {
          await this.jobs.enqueue(tx, 'requests.selectRelease', target);
        }
      }
    });
  }

  /** The quality profiles with the targets they have selected no release for, while a request resolves through it */
  private async findWaitingTargets(): Promise<QualityProfileTarget[]> {
    const rows = await this.em.find(
      QualityProfileRelease,
      { infoHash: null },
      {
        fields: [
          'qualityProfileId',
          'mediaType',
          'tmdbId',
          'season',
          'episode',
        ],
      },
    );
    const waiting: QualityProfileTarget[] = [];

    for (const row of rows) {
      const target: QualityProfileTarget = {
        qualityProfileId: row.qualityProfileId,
        mediaType: row.mediaType,
        tmdbId: row.tmdbId,
        season: row.season,
        episode: row.episode,
      };
      const requests = await this.requestsService.findRequestsResolvingThrough(
        this.em,
        target,
      );
      if (requests.length) waiting.push(target);
    }

    return waiting;
  }

  /**
   * Rejects the release that the quality profile of a user's source
   * selected for the target of the source, for everyone: the release is
   * not selected again, the quality profile selects another, and the
   * requests that resolved through it let go of its torrent. A request
   * that has its file from the release keeps it, until the next release is
   * selected for its episode or its movie.
   */
  async rejectRelease(target: SelectionTarget): Promise<void> {
    const { userId, mediaType, tmdbId, season, episode } = target;
    const ofTarget = { userId, mediaType, tmdbId, season, episode };

    await transactional(this.em, async (tx) => {
      const source = await tx.findOne(RequestSource, ofTarget);
      const row =
        source?.kind === 'quality-profile'
          ? await tx.findOne(
              QualityProfileRelease,
              qualityProfileTargetOf(source),
            )
          : null;
      if (!row?.infoHash) {
        throw new BadRequestException(
          'No quality profile has selected a release for this',
        );
      }

      await tx.nativeUpdate(
        QualityProfileRelease,
        { id: row.id },
        {
          infoHash: null,
          title: null,
          indexer: null,
          size: null,
          magnetUrl: null,
          torrentFile: null,
          waitUntil: null,
          rejectedInfoHashes: [
            ...new Set([...row.rejectedInfoHashes, row.infoHash]),
          ],
        },
      );
      // The requests wait again, which has the next release selected
      const requests = await this.requestsService.findRequestsResolvingThrough(
        tx,
        qualityProfileTargetOf(source),
      );
      await this.requestsService.reconcileBindingsLater(
        tx,
        requests.map((request) => request.id),
      );
      await this.serverLog.writeIn(
        tx,
        LogType.ReleaseRejected,
        `"${row.title}" was skipped for ${describeTarget(row)}`,
        { ...qualityProfileTargetOf(source), infoHash: row.infoHash, userId },
      );
      this.tellUsersOf([...requests, ofTarget]);
    });
  }

  /**
   * Selects the release of a quality profile for a target, when it has none
   * and a request waits for it: searches the indexers, and writes what the
   * quality profile makes of the releases to its row. The release it
   * selects, which the fulfilment then gets for the requests that resolve
   * through the row; or until when it waits for a better one, when it runs
   * again; or that it searched and accepts nothing yet.
   */
  private async selectRelease(target: QualityProfileTarget): Promise<void> {
    const row = await this.em.findOne(QualityProfileRelease, target);
    if (row?.infoHash) return;
    // The server searches for nothing that no request wants
    const waiting = await this.requestsService.findRequestsResolvingThrough(
      this.em,
      target,
    );
    if (!waiting.length) return;

    // Outside a transaction: the indexers are searched and the .torrent
    // file of the release is fetched
    const { qualityProfileId, ...releaseTarget } = target;
    const { release, torrent, waitUntil, found, accepted } =
      await this.indexersService.findRelease(
        qualityProfileId,
        releaseTarget,
        row?.rejectedInfoHashes ?? [],
      );
    const selection = {
      infoHash: torrent?.infoHash ?? null,
      title: release?.title ?? null,
      indexer: release?.indexer ?? null,
      size: release?.size ?? null,
      magnetUrl: release
        ? (release.magnetUrl ?? torrent.magnetUrl ?? null)
        : null,
      torrentFile: torrent?.torrentFile ?? null,
      searchedAt: new Date(),
      waitUntil: waitUntil ?? null,
    };

    await transactional(this.em, async (tx) => {
      if (row) {
        await tx.nativeUpdate(QualityProfileRelease, { id: row.id }, selection);
      } else {
        await tx.insert(QualityProfileRelease, {
          ...new QualityProfileRelease(),
          ...target,
          ...selection,
        });
      }

      // As they are now: a request can have come or gone during the search
      const requests = await this.requestsService.findRequestsResolvingThrough(
        tx,
        target,
      );
      if (release) {
        await this.requestsService.reconcileBindingsLater(
          tx,
          requests.map((request) => request.id),
        );
        await this.serverLog.writeIn(
          tx,
          LogType.ReleaseSelected,
          `"${release.title}" was selected for ${describeTarget(target)}, of ${found} releases, ${accepted} of them accepted`,
          { ...target, infoHash: torrent.infoHash, title: release.title },
        );
      } else if (waitUntil) {
        await this.jobs.enqueue(tx, 'requests.selectRelease', target, {
          runAt: waitUntil,
        });
      }
      // The clients show the search, the wait and the release from the row
      this.tellUsersOf(requests);
    });
  }

  /**
   * What refers to a quality profile that was deleted goes with it: the
   * sources of the users, whose requests then go by what is left, and what
   * it selected
   */
  private async forgetQualityProfile(qualityProfileId: string): Promise<void> {
    // The id was given to a new quality profile since
    const qualityProfiles = await this.indexersService.getQualityProfiles();
    if (qualityProfiles.some(({ id }) => id === qualityProfileId)) return;

    await transactional(this.em, async (tx) => {
      await this.requestsService.forgetQualityProfile(tx, qualityProfileId);
      await tx.nativeDelete(QualityProfileRelease, { qualityProfileId });
    });
  }

  /** Tells the clients of the users of requests that the sources of their title changed */
  private tellUsersOf(
    requests: Pick<MediaRequest, 'userId' | 'mediaType' | 'tmdbId'>[],
  ): void {
    for (const { userId, mediaType, tmdbId } of uniquePairs(
      requests.map(pairOf),
    )) {
      this.events.emit({
        type: 'requests',
        userId,
        data: { mediaType, tmdbId },
      });
    }
  }
}
