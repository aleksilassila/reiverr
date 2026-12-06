import { MediaType } from '../common/common.dto.js';
import {
  QualityProfileCodec,
  QualityProfileDto,
  QualityProfilePreference,
} from './quality-profile.dto.js';
import { parseReleaseQuality, ReleaseCodec } from './release-quality.utils.js';

const HOUR = 60 * 60 * 1000;
const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
const CODEC_NAMES: Record<ReleaseCodec, string> = {
  h264: 'H.264',
  hevc: 'HEVC',
  av1: 'AV1',
};

/** What a quality profile judges of a release */
export interface JudgedRelease {
  title: string;
  /** Bytes, 0 when the indexer does not say */
  size: number;
  seeders: number;
  /** The indexer or tracker by its name, as the user reads it */
  indexer: string;
  /** The indexers of the settings that list the release */
  indexerIds: string[];
  publishedAt?: Date;
}

/**
 * What the releases are of, which says how their size is measured
 *
 * @example
 * { mediaType: 'movie', episode: 0 }
 * { mediaType: 'series', episode: 3 }
 * // A season pack of a season of 6 episodes
 * { mediaType: 'series', episode: 0, episodesInSeason: 6 }
 */
export interface JudgedTarget {
  mediaType: MediaType;
  /** 0 for a season pack and for a movie, as the source rows are keyed */
  episode: number;
  /** For a season pack: the episodes of its season, which its size is divided by */
  episodesInSeason?: number;
}

/** What a quality profile says of a release: accepted, or the reason it is rejected */
export type Verdict = { accepted: true } | { accepted: false; reason: string };

const reject = (reason: string): Verdict => ({ accepted: false, reason });

function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }

  return `${Number(value.toFixed(1))} ${SIZE_UNITS[unit]}`;
}

/** The words of a title, in lower case: what the rejected words are matched against */
const wordsOf = (title: string): string[] =>
  title.toLowerCase().split(/[^\p{L}\p{N}]+/u);

/**
 * The verdict of a quality profile on a release. The first check that fails
 * gives the reason: a rejected word, the resolution, the codec, HDR, the
 * indexer, the seeders, the size.
 */
export function judgeRelease(
  qualityProfile: QualityProfileDto,
  release: JudgedRelease,
  target: JudgedTarget,
): Verdict {
  const words = wordsOf(release.title);
  const rejectedWord = qualityProfile.rejectedWords.find((word) =>
    words.includes(word),
  );
  if (rejectedWord) {
    return reject(`Has the rejected word ${rejectedWord.toUpperCase()}`);
  }

  const { resolution, codec, isHdr } = parseReleaseQuality(release.title);
  if (resolution === undefined) return reject('No resolution in the name');
  if (!qualityProfile.resolutions.includes(resolution)) {
    return reject(`${resolution}p is not accepted`);
  }
  // A release that names no codec is taken to be H.264
  if (
    qualityProfile.codec === QualityProfileCodec.H264 &&
    codec !== undefined &&
    codec !== 'h264'
  ) {
    return reject(`${CODEC_NAMES[codec]} is not accepted`);
  }
  if (isHdr && !qualityProfile.acceptsHdr) return reject('HDR is not accepted');

  const { indexerIds, minSeeders } = qualityProfile;
  if (indexerIds && !release.indexerIds.some((id) => indexerIds.includes(id))) {
    return reject(`${release.indexer} is not used`);
  }
  if (release.seeders < minSeeders) {
    return reject(
      `${release.seeders} ${release.seeders === 1 ? 'seeder' : 'seeders'}, fewer than ${minSeeders}`,
    );
  }

  const isMovie = target.mediaType === MediaType.Movie;
  const maxBytes = isMovie
    ? qualityProfile.maxMovieBytes
    : qualityProfile.maxEpisodeBytes;
  const measuresSize =
    maxBytes !== null ||
    qualityProfile.prefer === QualityProfilePreference.Smallest;
  if (measuresSize && !release.size) return reject('The size is not known');

  const isSeasonPack = !isMovie && target.episode === 0;
  const bytes = isSeasonPack
    ? release.size / Math.max(1, target.episodesInSeason ?? 1)
    : release.size;
  if (maxBytes !== null && bytes > maxBytes) {
    return reject(
      `${formatBytes(bytes)}${isMovie ? '' : ' an episode'}, over ${formatBytes(maxBytes)}`,
    );
  }

  return { accepted: true };
}

/** Orders accepted releases, the one the quality profile prefers first */
export function compareReleases(
  qualityProfile: QualityProfileDto,
): (a: JudgedRelease, b: JudgedRelease) => number {
  const resolutionOf = (release: JudgedRelease) =>
    parseReleaseQuality(release.title).resolution ?? 0;
  const bySeeders = (a: JudgedRelease, b: JudgedRelease) =>
    b.seeders - a.seeders;

  switch (qualityProfile.prefer) {
    case QualityProfilePreference.Resolution:
      return (a, b) => resolutionOf(b) - resolutionOf(a) || bySeeders(a, b);
    case QualityProfilePreference.Smallest:
      return (a, b) => a.size - b.size || bySeeders(a, b);
    case QualityProfilePreference.Seeders:
      return bySeeders;
  }
}

/**
 * The release a quality profile selects of the releases of a target: the
 * accepted one it prefers. With the resolution preferred and a wait time, a
 * release below the first resolution is selected only once the earliest
 * accepted release has been out for the wait time, and until then the answer
 * is when the wait ends. A release that does not say when it came out counts
 * as out long ago. Neither when nothing is accepted.
 */
export function chooseRelease<R extends JudgedRelease>(
  qualityProfile: QualityProfileDto,
  releases: R[],
  target: JudgedTarget,
  now: Date,
): { release?: R; waitUntil?: Date } {
  const accepted = releases
    .filter((release) => judgeRelease(qualityProfile, release, target).accepted)
    .sort(compareReleases(qualityProfile));
  const best = accepted[0];
  if (!best) return {};

  const firstResolution = Math.max(...qualityProfile.resolutions);
  const waitsForFirstResolution =
    qualityProfile.prefer === QualityProfilePreference.Resolution &&
    qualityProfile.waitHours > 0 &&
    parseReleaseQuality(best.title).resolution !== firstResolution;
  if (waitsForFirstResolution) {
    const earliest = Math.min(
      ...accepted.map((release) => release.publishedAt?.getTime() ?? 0),
    );
    const waitUntil = new Date(earliest + qualityProfile.waitHours * HOUR);
    if (now < waitUntil) return { waitUntil };
  }

  return { release: best };
}
