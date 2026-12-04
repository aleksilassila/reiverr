import * as path from 'path';

const VIDEO_EXTENSIONS = new Set([
  '.mkv',
  '.mp4',
  '.m4v',
  '.webm',
  '.avi',
  '.mov',
  '.ts',
  '.m2ts',
  '.wmv',
  '.flv',
  '.mpg',
  '.mpeg',
]);

const SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt']);

// "S01E02", "S01E01E02", "S01E01-E02", "S01E01-S01E02" and "S01E01-02" (Sonarr multi-episode styles)
const SEASON_EPISODE_PATTERN =
  /(?<![a-z0-9])s(\d{1,2})[ ._-]?e(\d{1,3})(?:(?:[ ._-]*(?:s\d{1,2})?[ ._-]?e|-)(\d{1,3}))?(?![a-z0-9])/i;
// "1x02"
const SEASON_X_EPISODE_PATTERN =
  /(?<![a-z0-9])(\d{1,2})x(\d{1,3})(?![a-z0-9])/i;

/**
 * The episodes a video file is by its name (`parseEpisodeNumbers`), every
 * episode of a multi-episode range
 *
 * @example
 * // "Money Heist - S01E01-E03.mkv"
 * { season: 1, episodes: [1, 2, 3] }
 * // "Money Heist - 1x02.mkv"
 * { season: 1, episodes: [2] }
 */
export interface ParsedEpisodeNumbers {
  season: number;
  episodes: number[];
}

export function isVideoFile(fileName: string): boolean {
  return VIDEO_EXTENSIONS.has(path.extname(fileName).toLowerCase());
}

export function isSubtitleFile(fileName: string): boolean {
  return SUBTITLE_EXTENSIONS.has(path.extname(fileName).toLowerCase());
}

export function parseEpisodeNumbers(
  fileName: string,
): ParsedEpisodeNumbers | undefined {
  const match =
    SEASON_EPISODE_PATTERN.exec(fileName) ??
    SEASON_X_EPISODE_PATTERN.exec(fileName);

  if (!match) return undefined;

  const season = Number(match[1]);
  const first = Number(match[2]);
  const last = match[3] !== undefined ? Number(match[3]) : first;

  const episodes: number[] = [];
  for (let episode = first; episode <= Math.max(first, last); episode++) {
    episodes.push(episode);
  }

  return { season, episodes };
}
