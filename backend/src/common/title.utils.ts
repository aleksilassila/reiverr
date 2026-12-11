/**
 * Reduces a title to a comparison key so that punctuation, casing and characters
 * Radarr and Sonarr strip from folder names ("Title: Part 2" -> "Title Part 2") do not matter.
 */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/&/g, 'and')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function yearOf(date?: string): number | undefined {
  const year = date ? Number(date.slice(0, 4)) : NaN;
  return Number.isNaN(year) ? undefined : year;
}

/**
 * The names of a title as `normalizeTitle` reads them, with the year it
 * first came out: what the names of folders and releases are matched
 * against
 *
 * @example
 * // The series Money Heist
 * { titles: ['moneyheist', 'lacasadepapel'], year: 2017 }
 */
export interface TitleNames {
  titles: string[];
  year?: number;
}

/** The names of a title, as its name and its original name, with the date it first came out */
export const titleNamesOf = (names: string[], date?: string): TitleNames => ({
  titles: names.filter(Boolean).map(normalizeTitle),
  year: yearOf(date),
});

/** The names of a movie, from its TMDB document */
export const titleNamesOfMovie = (movie: {
  title?: string;
  original_title?: string;
  release_date?: string;
}): TitleNames =>
  titleNamesOf([movie.title, movie.original_title], movie.release_date);

/** The names of a series, from its TMDB document */
export const titleNamesOfSeries = (series: {
  name?: string;
  original_name?: string;
  first_air_date?: string;
}): TitleNames =>
  titleNamesOf([series.name, series.original_name], series.first_air_date);
