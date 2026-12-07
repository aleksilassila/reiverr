import type { EntityManager } from '@mikro-orm/sqlite';
import { randomUUID } from 'node:crypto';
import { EpisodeRefDto, MediaType, Pair } from '../common/common.dto.js';
import { Transaction } from '../common/transaction.utils.js';
import type { QualityProfileTarget } from '../jobs/job-types.js';
import { QualityProfileRelease } from './quality-profile-release.entity.js';
import { RequestSource } from './request-source.entity.js';
import type { MediaRequest } from './request.entity.js';

/** A release as it was selected, by a user or by a quality profile, resolved: what downloads needs to get the torrent */
export interface SelectedRelease {
  infoHash: string;
  title: string;
  indexer: string;
  size: number;
  magnetUrl?: string;
  torrentFile?: Buffer;
}

/**
 * Where the request of a user for an episode or a movie gets its file: the
 * release the user picked or their quality profile selected, or a file in
 * the library
 */
export type ResolvedSource =
  | {
      kind: 'torrent';
      release: SelectedRelease;
      /**
       * The torrent was selected for this episode alone, or for the movie,
       * so its only video is the episode, whatever the file is called
       */
      forEpisode: boolean;
    }
  | { kind: 'file'; mediaFileId: string };

/** The release columns of a source row or of a quality profile release, when the row has its release */
function toSelectedRelease(
  row: Pick<
    RequestSource,
    'infoHash' | 'title' | 'indexer' | 'size' | 'magnetUrl' | 'torrentFile'
  >,
): SelectedRelease | undefined {
  const { infoHash, title, indexer, size, magnetUrl, torrentFile } = row;
  if (infoHash == null || title == null || indexer == null || size == null) {
    return undefined;
  }

  return {
    infoHash,
    title,
    indexer,
    size,
    magnetUrl: magnetUrl ?? undefined,
    torrentFile: torrentFile ?? undefined,
  };
}

/**
 * Whether a source row is a source for the requests of its target: a
 * torrent with its release, a file, and a quality profile as soon as it is
 * selected, before it has selected anything. Download ahead goes by this.
 */
export const hasSource = (source: RequestSource): boolean =>
  source.kind === 'quality-profile'
    ? source.qualityProfileId != null
    : !!toResolvedSource(source);

/**
 * What a source row gives the requests of its target, once it is resolved:
 * the release or the file a user picked, or for a quality profile source
 * the release its quality profile selected, which is the row of the quality
 * profile and the target of the source. Nothing while there is no release.
 * The fulfilment goes by this.
 */
export function toResolvedSource(
  source: RequestSource,
  qualityProfileRelease?: QualityProfileRelease,
): ResolvedSource | undefined {
  if (source.kind === 'file') {
    return source.mediaFileId == null
      ? undefined
      : { kind: 'file', mediaFileId: source.mediaFileId };
  }

  const release = toSelectedRelease(
    source.kind === 'quality-profile' ? (qualityProfileRelease ?? {}) : source,
  );

  return (
    release && {
      kind: 'torrent',
      release,
      forEpisode: source.mediaType === MediaType.Movie || source.episode !== 0,
    }
  );
}

/** The source the request of an episode or a movie goes by, of the sources of its pair: its own, else its season's */
export const findSourceInEffect = (
  sources: RequestSource[],
  { season, episode }: EpisodeRefDto,
): RequestSource | undefined =>
  sources.find((s) => s.season === season && s.episode === episode) ??
  sources.find((s) => s.season === season && s.episode === 0);

/** Whether an episode comes after another in watch order, where the seasons follow each other */
export const isAfter = (
  episode: EpisodeRefDto,
  other: EpisodeRefDto,
): boolean =>
  episode.season > other.season ||
  (episode.season === other.season && episode.episode > other.episode);

/** What the quality profile of a quality profile source selects a release for: the target of the source */
export const qualityProfileTargetOf = (
  source: RequestSource,
): QualityProfileTarget => ({
  qualityProfileId: source.qualityProfileId,
  mediaType: source.mediaType,
  tmdbId: source.tmdbId,
  season: source.season,
  episode: source.episode,
});

const qualityProfileTargetKey = (target: QualityProfileTarget) =>
  `${target.qualityProfileId}:${target.mediaType}:${target.tmdbId}:${target.season}:${target.episode}`;

/** Gives the quality profile release a source resolves through, of the ones given: that of its quality profile and target */
export function toQualityProfileReleaseLookup(
  qualityProfileReleases: QualityProfileRelease[],
): (source: RequestSource) => QualityProfileRelease | undefined {
  const byTarget = new Map(
    qualityProfileReleases.map((row) => [qualityProfileTargetKey(row), row]),
  );

  return (source) =>
    source.kind === 'quality-profile'
      ? byTarget.get(qualityProfileTargetKey(qualityProfileTargetOf(source)))
      : undefined;
}

/**
 * Reads the quality profile releases that the quality profile sources of a
 * title resolve through, without their .torrent files, and gives the one of
 * a source
 */
export async function findQualityProfileReleases(
  em: EntityManager,
  { mediaType, tmdbId }: Pick<Pair, 'mediaType' | 'tmdbId'>,
  sources: RequestSource[],
): Promise<(source: RequestSource) => QualityProfileRelease | undefined> {
  const qualityProfileIds = [
    ...new Set(sources.flatMap((source) => source.qualityProfileId ?? [])),
  ];
  const qualityProfileReleases = qualityProfileIds.length
    ? await em.find(QualityProfileRelease, {
        mediaType,
        tmdbId,
        qualityProfileId: { $in: qualityProfileIds },
      })
    : [];

  return toQualityProfileReleaseLookup(qualityProfileReleases);
}

/** A request is active when it is approved and its source is resolved: what the fulfilment acts on */
export const isActive = (request: {
  approved: boolean;
  source?: ResolvedSource;
}): boolean => request.approved && !!request.source;

/** Makes a source what the requests of its target get their files from, in place of the one they had */
export async function writeSource(
  tx: Transaction,
  source: Omit<RequestSource, 'id' | 'createdAt'>,
): Promise<void> {
  const { userId, mediaType, tmdbId, season, episode } = source;
  await tx.nativeDelete(RequestSource, {
    userId,
    mediaType,
    tmdbId,
    season,
    episode,
  });
  await tx.insert(RequestSource, {
    ...source,
    id: randomUUID(),
    createdAt: new Date(),
  });
}

export const pairOf = ({
  userId,
  mediaType,
  tmdbId,
}: Pick<MediaRequest, 'userId' | 'mediaType' | 'tmdbId'>): Pair => ({
  userId,
  mediaType,
  tmdbId,
});

/** The movie or the episode a request is for, as the files of the library are keyed */
export const mediaOf = ({
  mediaType,
  tmdbId,
  season,
  episode,
}: Pick<MediaRequest, 'mediaType' | 'tmdbId' | 'season' | 'episode'>) => ({
  mediaType,
  tmdbId,
  season,
  episode,
});
