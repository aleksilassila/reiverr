import type { MediaRequestDto } from '$lib/apis/reiverr/reiverr.openapi';
import { episodeKey, type SeriesRequests } from '$lib/queries/requests.queries';
import { describe, expect, it } from 'vitest';
import { getEpisodeRequestStatus, getEpisodeToggle } from './episode-status';

/** The requests of episodes of season 1, the pinned ones named, with what the rule does with episodes */
const requestsOf = (
	episodes: number[],
	options: {
		pinned?: number[];
		ruleEffects?: [number, 'requested' | 'deleted'][];
		keepNext?: number;
		sources?: number[];
	} = {}
): SeriesRequests => ({
	requests: new Map(
		episodes.map((episode) => [
			episodeKey(1, episode),
			{
				season: 1,
				episode,
				approved: true,
				pinned: !!options.pinned?.includes(episode)
			} as MediaRequestDto
		])
	),
	rule: { keepNext: options.keepNext ?? null, keepWatched: null, keepWatchedHours: null },
	ruleEffects: new Map(
		(options.ruleEffects ?? []).map(([episode, effect]) => [episodeKey(1, episode), effect])
	),
	sources: new Map(
		(options.sources ?? []).map((episode) => [episodeKey(1, episode), { mediaFileId: 'file' }])
	),
	fulfilments: new Map()
});

const toggle = (requests: SeriesRequests, episode: number) => {
	const { requested, pinned } = getEpisodeToggle(requests, 1, episode);

	return { requested, pinned };
};

describe('getEpisodeToggle', () => {
	it('requests and unrequests an episode the rule does nothing with', () => {
		const requests = requestsOf([1]);
		expect(toggle(requests, 1)).toEqual({ requested: false, pinned: undefined });
		expect(toggle(requests, 2)).toEqual({ requested: true, pinned: false });
		expect(getEpisodeToggle(requests, 1, 2).episodes).toEqual([{ season: 1, episode: 2 }]);
	});

	it('unpins a pinned request, whatever the rule does with it', () => {
		const requests = requestsOf([1, 2], { pinned: [1, 2], ruleEffects: [[1, 'deleted']] });
		expect(toggle(requests, 1)).toEqual({ requested: true, pinned: false });
		expect(toggle(requests, 2)).toEqual({ requested: true, pinned: false });
	});

	it('pins a request download ahead would make again', () => {
		const requests = requestsOf([2], { ruleEffects: [[2, 'requested']] });
		expect(toggle(requests, 2)).toEqual({ requested: true, pinned: true });
	});

	it('requests an episode pinned when the keep settings would delete its request', () => {
		const requests = requestsOf([], { ruleEffects: [[1, 'deleted']] });
		expect(toggle(requests, 1)).toEqual({ requested: true, pinned: true });
	});
});

describe('getEpisodeRequestStatus', () => {
	const tagOf = (requests: SeriesRequests, episode: number, watched = false) =>
		getEpisodeRequestStatus({ requests }, 1, episode, watched).tags.primary?.label;

	it('says which episodes download ahead requests later', () => {
		const requests = requestsOf([1], { keepNext: 1, sources: [1, 2, 3] });
		expect(tagOf(requests, 2)).toBe('Automatic');
		// Not a watched episode, one without a source, or one that is requested
		expect(tagOf(requests, 3, true)).toBeUndefined();
		expect(tagOf(requests, 4)).toBeUndefined();
		expect(tagOf(requests, 1)).toBeUndefined();
		// Nor without download ahead
		expect(tagOf(requestsOf([], { sources: [2] }), 2)).toBeUndefined();
	});

	it('says which episodes are requested pinned', () => {
		const requests = requestsOf([2], {
			pinned: [2],
			ruleEffects: [
				[1, 'deleted'],
				[2, 'deleted']
			]
		});
		expect(getEpisodeRequestStatus({ requests }, 1, 1, true)).toMatchObject({
			pinned: false,
			pinnedWhenRequested: true
		});
		expect(getEpisodeRequestStatus({ requests }, 1, 2, true)).toMatchObject({
			pinned: true,
			pinnedWhenRequested: false
		});
	});
});
