export interface TmdbKeyword {
	id?: number;
	name?: string;
}

export interface KeywordGroup<T> {
	keyword: { id: number; name: string };
	items: T[];
}

/**
 * Groups titles by the TMDB keywords they share, the keywords shared by the most titles first.
 * A keyword is left out when fewer than `minItems` titles have it, or when most of its titles
 * are in a group already picked, so that the rows are not the same titles under another name.
 */
export function groupByKeyword<T>(
	titles: { item: T; keywords: TmdbKeyword[] }[],
	{ minItems = 3, maxGroups = 3 }: { minItems?: number; maxGroups?: number } = {}
): KeywordGroup<T>[] {
	const groups = new Map<number, KeywordGroup<T>>();

	for (const { item, keywords } of titles) {
		for (const { id, name } of keywords) {
			if (id === undefined || !name) continue;
			const group = groups.get(id) ?? { keyword: { id, name }, items: [] };
			if (!group.items.includes(item)) group.items.push(item);
			groups.set(id, group);
		}
	}

	const picked: KeywordGroup<T>[] = [];
	const shown = new Set<T>();

	for (const group of [...groups.values()].sort((a, b) => b.items.length - a.items.length)) {
		if (picked.length >= maxGroups) break;
		if (group.items.length < minItems) break;
		const alreadyShown = group.items.filter((item) => shown.has(item)).length;
		if (alreadyShown * 2 > group.items.length) continue;

		picked.push(group);
		group.items.forEach((item) => shown.add(item));
	}

	return picked;
}

/** The keyword as a row heading: TMDB keywords are lower case */
export const keywordHeading = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
