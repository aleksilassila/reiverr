import { parseEpisodeNumbers } from '../common/file-name.utils.js';
import { normalizeTitle } from '../common/title.utils.js';

export type ReleaseKind = 'episode' | 'season-pack' | 'other';

export interface ParsedReleaseTitle {
  kind: ReleaseKind;
  seasons: number[];
  episodes: number[];
}

/**
 * What the title of a movie release says of its movie
 * (`parseMovieReleaseTitle`)
 *
 * @example
 * // "The.Matrix.1999.REMASTERED.1080p.BluRay.x264-GRP"
 * { title: 'thematrix', year: 1999 }
 */
export interface ParsedMovieReleaseTitle {
  /** The name as a comparison key, as `normalizeTitle` reads the title of the movie */
  title: string;
  year?: number;
}

/**
 * What the title of a series release says of its series
 * (`parseSeriesReleaseName`): the name before the season and episode
 * numbers, and the year that releases tell series of one name apart by
 *
 * @example
 * // "Doctor.Who.2005.S01E02.1080p.WEB.h264-GRP"
 * { title: 'doctorwho', year: 2005 }
 */
export type ParsedSeriesReleaseName = ParsedMovieReleaseTitle;

// The patterns below follow Sonarr's release parser (NzbDrone.Core/Parser/Parser.cs):
// quality and codec tokens are removed first so their digits are not read as
// season or episode numbers, an episode number makes the release an episode
// release, and a season marker without one makes it a season pack.
const QUALITY_PATTERN =
  /(?:480|540|576|720|1080|2160)[ip]|[xh][\W_]?26[45]|(?:ddp?|aac|ac3|dts|eac3)[\W_]?\d[\W_]\d|848x480|1280x720|1920x1080|3840x2160|(?:8|10)[\W_]?bit/gi;

const SEASON_MARKER = String.raw`(?:s|(?:seasons?|saison|series|stagione)[-_. ]?)`;

// "S01", "Season 1", "Season.01"; not "S01 05" or "S2019"
const SEASON_PATTERN = new RegExp(
  String.raw`(?<![a-z0-9])${SEASON_MARKER}(\d{1,2})(?![a-z0-9]|[-_. ]\d{1,3}(?!\d))`,
  'gi',
);
// "S01-S03", "S01-03", "Season 1-3", "Seasons 1 to 3"
const SEASON_RANGE_PATTERN = new RegExp(
  String.raw`(?<![a-z0-9])${SEASON_MARKER}(\d{1,2})[_. ]{0,2}(?:-|to|thru)[_. ]{0,2}${SEASON_MARKER}?(\d{1,2})(?![a-z0-9])`,
  'i',
);
// "S01 Part 2", "S01 Vol 1"
const PARTIAL_SEASON_PATTERN =
  /(?<![a-z0-9])s\d{1,2}[\W_]+(?:part|vol(?:ume)?)[\W_]?\d{1,2}(?![a-z0-9])/i;
// "S01 EXTRAS", "S01 SUBPACK"
const SEASON_EXTRAS_PATTERN = new RegExp(
  String.raw`(?<![a-z0-9])${SEASON_MARKER}\d{1,2}[-_. ]+(?:extras|subpack)(?![a-z0-9])`,
  'i',
);

export function parseReleaseTitle(title: string): ParsedReleaseTitle {
  const simpleTitle = title.replace(QUALITY_PATTERN, ' ');

  const episode = parseEpisodeNumbers(simpleTitle);
  if (episode) {
    return {
      kind: 'episode',
      seasons: [episode.season],
      episodes: episode.episodes,
    };
  }

  const range = SEASON_RANGE_PATTERN.exec(simpleTitle);
  const numbers =
    range && Number(range[2]) > Number(range[1])
      ? [Number(range[1]), Number(range[2])]
      : [...simpleTitle.matchAll(SEASON_PATTERN)].map((m) => Number(m[1]));

  if (!numbers.length) return { kind: 'other', seasons: [], episodes: [] };

  const seasons: number[] = [];
  for (let s = Math.min(...numbers); s <= Math.max(...numbers); s++) {
    seasons.push(s);
  }

  const isPack =
    !PARTIAL_SEASON_PATTERN.test(simpleTitle) &&
    !SEASON_EXTRAS_PATTERN.test(simpleTitle);

  return { kind: isPack ? 'season-pack' : 'other', seasons, episodes: [] };
}

// A year as a token of its own: "Name.2019.1080p", "Name (2019)"; not part of a longer number
const YEAR_PATTERN = /(?<![a-z0-9])((?:19|20)\d{2})(?![a-z0-9])/gi;
// Where the source and codec tokens begin, which end the name of a release without a year
const SOURCE_PATTERN =
  /[\W_](?:blu-?ray|bd-?rip|br-?rip|web-?dl|web-?rip|web|hdtv|dvd-?rip|dvd|hd-?rip|remux|uhd|hdr(?:10)?|hevc|avc|aac|ac3|dts|atmos|truehd|multi|proper|repack|internal|complete)(?![a-z0-9])/i;
// Editions, which the name of a movie does not have (Radarr's edition tokens)
const EDITION_PATTERN =
  /[\W_](?:directors?[\W_]?cut|extended(?:[\W_](?:cut|edition))?|unrated|uncut|theatrical(?:[\W_]cut)?|remastered|imax|final[\W_]cut|ultimate[\W_](?:cut|edition)|special[\W_]edition|collectors?[\W_]edition|anniversary[\W_]edition|limited|criterion)(?![a-z0-9])/gi;
// "[Group] Name 2019"
const GROUP_PREFIX_PATTERN = /^\s*\[[^\]]*\]\s*/;

/**
 * The movie of a release, after Radarr's parser: the name is what comes
 * before the last year, or before the first source token when there is no
 * year, without the editions. A year that nothing comes before is part of
 * the name ("2001.A.Space.Odyssey.1968").
 */
export function parseMovieReleaseTitle(title: string): ParsedMovieReleaseTitle {
  const simpleTitle = title
    .replace(GROUP_PREFIX_PATTERN, '')
    .replace(QUALITY_PATTERN, ' ');
  const years = [...simpleTitle.matchAll(YEAR_PATTERN)].filter((match) =>
    /[a-z0-9]/i.test(simpleTitle.slice(0, match.index)),
  );
  const year = years[years.length - 1];

  let name = year ? simpleTitle.slice(0, year.index) : simpleTitle;
  if (!year) {
    const source = SOURCE_PATTERN.exec(name);
    if (source) name = name.slice(0, source.index);
  }
  name = name.replace(EDITION_PATTERN, ' ');

  return {
    title: normalizeTitle(name),
    ...(year && { year: Number(year[1]) }),
  };
}

/**
 * The names a release of a movie or a series may carry, as `normalizeTitle`
 * reads them, with the year of the title
 *
 * @example
 * { titles: ['moneyheist', 'lacasadepapel'], year: 2017 }
 */
export interface ReleaseNames {
  titles: string[];
  year?: number;
}

/**
 * Whether the name of a release is that of a title: one of its names, with
 * the year, when the release has one, within one of the title's; or the
 * name with the year is the name ("Blade Runner 2049")
 */
function isNamed(
  { title, year }: ParsedMovieReleaseTitle,
  names: ReleaseNames,
): boolean {
  if (year !== undefined && names.titles.includes(`${title}${year}`)) {
    return true;
  }
  if (!names.titles.includes(title)) return false;

  return (
    year === undefined ||
    names.year === undefined ||
    Math.abs(year - names.year) <= 1
  );
}

/**
 * Whether a release is of a movie, by its title: the name and the year are
 * the movie's (`isNamed`). Not an episode or a season pack of a series of
 * the same name.
 */
export function isReleaseOfMovie(
  releaseTitle: string,
  movie: ReleaseNames,
): boolean {
  return (
    parseReleaseTitle(releaseTitle).kind === 'other' &&
    isNamed(parseMovieReleaseTitle(releaseTitle), movie)
  );
}

// Where the numbers of a series release begin, which end its name: "S01E02", "S01", "Season 1", "1x02"
const NUMBERING_PATTERN = new RegExp(
  String.raw`(?<![a-z0-9])(?:${SEASON_MARKER}\d{1,2}(?!\d)|\d{1,2}x\d{1,3}(?![a-z0-9]))`,
  'i',
);
// A year that ends a name it is not the whole of: "Doctor.Who.2005.", "Doctor Who (2005) - "
const TRAILING_YEAR_PATTERN = /^(.*[a-z0-9].*?)[\W_]((?:19|20)\d{2})[\W_]*$/i;

/**
 * The series of a release: the name is what comes before the season and
 * episode numbers, without the year it ends with. A year that nothing
 * comes before is the name ("1923.S01E01").
 */
export function parseSeriesReleaseName(title: string): ParsedSeriesReleaseName {
  const simpleTitle = title
    .replace(GROUP_PREFIX_PATTERN, '')
    .replace(QUALITY_PATTERN, ' ');
  const numbering = NUMBERING_PATTERN.exec(simpleTitle);
  const name = numbering ? simpleTitle.slice(0, numbering.index) : simpleTitle;
  const year = TRAILING_YEAR_PATTERN.exec(name);

  return {
    title: normalizeTitle(year ? year[1] : name),
    ...(year && { year: Number(year[2]) }),
  };
}

/**
 * Whether a release is of a series, by its title: an episode or a season
 * pack whose name and year are the series' (`isNamed`). Which season and
 * episodes it has is `parseReleaseTitle`'s to say.
 */
export function isReleaseOfSeries(
  releaseTitle: string,
  series: ReleaseNames,
): boolean {
  return (
    parseReleaseTitle(releaseTitle).kind !== 'other' &&
    isNamed(parseSeriesReleaseName(releaseTitle), series)
  );
}
