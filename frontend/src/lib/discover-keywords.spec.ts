import { describe, expect, it } from 'vitest';
import { groupByKeyword, keywordHeading } from './discover-keywords';

const heist = { id: 1, name: 'heist' };
const space = { id: 2, name: 'space' };
const robot = { id: 3, name: 'robot' };
const time = { id: 4, name: 'time travel' };

const titles = (...keywordsOfTitles: { id: number; name: string }[][]) =>
	keywordsOfTitles.map((keywords, index) => ({ item: index, keywords }));

const ids = (groups: ReturnType<typeof groupByKeyword>) => groups.map((g) => g.keyword.id);

describe('groupByKeyword', () => {
	it('puts the keywords shared by the most titles first', () => {
		const groups = groupByKeyword(
			titles([heist, space], [heist, robot], [heist], [space], [space], [robot], [robot], [robot])
		);

		expect(ids(groups)).toEqual([robot.id, heist.id, space.id]);
		expect(groups[0]?.items).toEqual([1, 5, 6, 7]);
	});

	it('leaves out keywords with fewer titles than the minimum', () => {
		const groups = groupByKeyword(titles([heist], [heist], [heist], [space], [space]));

		expect(ids(groups)).toEqual([heist.id]);
	});

	it('leaves out a keyword whose titles are mostly in a row already', () => {
		const groups = groupByKeyword(
			titles([space, robot], [space, robot], [space, robot], [space], [time], [time], [time])
		);

		expect(ids(groups)).toEqual([space.id, time.id]);
	});

	it('returns at most the given number of groups', () => {
		const groups = groupByKeyword(
			titles(...[heist, space, robot, time].flatMap((k) => [[k], [k], [k]])),
			{ maxGroups: 2 }
		);

		expect(groups).toHaveLength(2);
	});

	it('counts a title once for a keyword listed twice and skips keywords without an id or name', () => {
		const groups = groupByKeyword(
			[
				{ item: 'a', keywords: [heist, heist, { name: 'nameless' }, { id: 9 }] },
				{ item: 'b', keywords: [heist] },
				{ item: 'c', keywords: [heist] }
			],
			{ minItems: 3 }
		);

		expect(groups).toEqual([{ keyword: heist, items: ['a', 'b', 'c'] }]);
	});

	it('returns nothing for no titles', () => {
		expect(groupByKeyword([])).toEqual([]);
	});
});

describe('keywordHeading', () => {
	it('capitalizes the first letter', () => {
		expect(keywordHeading('time travel')).toBe('Time travel');
	});
});
