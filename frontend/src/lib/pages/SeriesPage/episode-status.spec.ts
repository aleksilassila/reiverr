import type {
	MediaRequestDto,
	QualityProfileDto,
	RequestSourceDto,
	TmdbSeriesFull
} from '$lib/apis/reiverr/reiverr.openapi';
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
	rule: {
		keepNext: options.keepNext ?? null,
		keepWatched: null,
		keepWatchedHours: null,
		upcomingQualityProfileId: null
	},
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

describe('the tag of a request whose quality profile has selected no release', () => {
	const HOUR = 3_600_000;
	const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
	const HD = { id: 'hd', name: 'HD 1080p', resolutions: [1080, 720] } as QualityProfileDto;
	/** Season 1 with its two episodes airing at the given hours from now */
	const seriesAiring = (...hours: (number | undefined)[]) =>
		({
			seasons: [
				{
					season_number: 1,
					episodes: hours.map((hour, index) => ({
						episode_number: index + 1,
						air_date: hour === undefined ? undefined : fromNow(hour)
					}))
				}
			]
		}) as TmdbSeriesFull;
	/** The status of the first episode, requested, with the source for it (episode 1) or for its season (0) */
	const statusOf = (
		source: RequestSourceDto,
		{ sourceEpisode = 1, tmdbSeries = seriesAiring(-48, -24) } = {}
	) => {
		const requests = requestsOf([1]);
		requests.sources.set(episodeKey(1, sourceEpisode), source);

		return getEpisodeRequestStatus({ requests, qualityProfiles: [HD], tmdbSeries }, 1, 1, false);
	};
	const tagOf = (...args: Parameters<typeof statusOf>) => statusOf(...args).tags.primary;
	const searched = { searchedAt: fromNow(-1), rejectedInfoHashes: [] };

	it('names the quality profile until it has selected a release, dimmed', () => {
		expect(statusOf({ qualityProfileId: 'hd' })).toMatchObject({
			sourceName: 'HD 1080p',
			sourceDimmed: true
		});
		const release = { infoHash: 'hash', title: 'Show.S01E01.1080p', indexer: 'i', size: 1 };
		expect(
			statusOf({ qualityProfileId: 'hd', qualityProfileRelease: { ...searched, release } })
		).toMatchObject({ sourceName: 'Show.S01E01.1080p', sourceDimmed: false, infoHash: 'hash' });
		// Of the season pack the quality profile of the season selected, as of one picked by hand
		expect(
			statusOf(
				{ qualityProfileId: 'hd', qualityProfileRelease: { ...searched, release } },
				{ sourceEpisode: 0 }
			)
		).toMatchObject({ sourceName: 'Show.S01E01.1080p', sourceDimmed: true });
	});

	it('says that the indexers are yet to be searched', () => {
		expect(tagOf({ qualityProfileId: 'hd' })).toMatchObject({
			label: 'Searching',
			type: 'progress'
		});
	});

	it('says for how long a better release is waited for', () => {
		expect(
			tagOf({
				qualityProfileId: 'hd',
				qualityProfileRelease: { ...searched, waitUntil: fromNow(3.5) }
			})
		).toMatchObject({ label: 'Waiting for 1080p · 4h', type: 'default' });
		// A wait that is over is waited for no more
		expect(
			tagOf({
				qualityProfileId: 'hd',
				qualityProfileRelease: { ...searched, waitUntil: fromNow(-1) }
			})
		).toMatchObject({ label: 'Waiting for release' });
	});

	it('words the wait for a release by the air date, which changes nothing else', () => {
		const waiting = { qualityProfileId: 'hd', qualityProfileRelease: searched };

		expect(tagOf(waiting)).toMatchObject({ label: 'Waiting for release', type: 'default' });
		expect(tagOf(waiting, { tmdbSeries: seriesAiring(47, 200) })).toMatchObject({
			label: 'Airs in 47h',
			type: 'secondary'
		});
		expect(tagOf(waiting, { tmdbSeries: seriesAiring(-8 * 24, 0) })).toMatchObject({
			label: 'No match',
			type: 'error'
		});
		// Without a date it waits
		expect(tagOf(waiting, { tmdbSeries: seriesAiring(undefined, undefined) })).toMatchObject({
			label: 'Waiting for release'
		});
	});

	it('waits for a season pack under the quality profile of the season, until a week after the season has aired', () => {
		const waiting = { qualityProfileId: 'hd', qualityProfileRelease: searched };
		const season = (...hours: (number | undefined)[]) =>
			tagOf(waiting, { sourceEpisode: 0, tmdbSeries: seriesAiring(...hours) })?.label;

		expect(season(-400, 48)).toBe('Waiting for a season pack');
		expect(season(-400, -48)).toBe('Waiting for a season pack');
		expect(season(-400, -8 * 24)).toBe('No match');
		expect(season(-400, undefined)).toBe('Waiting for a season pack');
	});

	it('requests an episode with a quality profile later, as one with any other source', () => {
		const requests = requestsOf([], { keepNext: 1 });
		requests.sources.set(episodeKey(1, 2), { qualityProfileId: 'hd' });

		expect(getEpisodeRequestStatus({ requests }, 1, 2, false).tags.primary?.label).toBe(
			'Automatic'
		);
	});
});
