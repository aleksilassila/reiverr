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
