import { tmdbApi as legacyTmdbApi, type TmdbPersonFull } from '$lib/apis/tmdb/tmdb-api';
import { groupByKeyword } from '$lib/discover-keywords';
import { tmdbApi, tmdbApi4, user } from '$lib/stores/user.store';
import { queryOptions } from '@tanstack/svelte-query';
import { invalidate, pagedQueryOptions, queryClient, type MediaType } from './query-client';

/** The backend's proxy caches TMDB for a day */
const HOUR = 3_600_000;
/** How many recommendations have their keywords fetched, one request each */
const KEYWORD_SAMPLE_SIZE = 30;

export const tmdbKeys = {
	all: ['tmdb'] as const,
	trending: (mediaType: MediaType) => [...tmdbKeys.all, 'trending', mediaType] as const,
	upcoming: (mediaType: MediaType) => [...tmdbKeys.all, 'upcoming', mediaType] as const,
	nowStreaming: () => [...tmdbKeys.all, 'now-streaming'] as const,
	digitalReleases: () => [...tmdbKeys.all, 'digital-releases'] as const,
	/** Everything read with the user's TMDB account: what connecting or disconnecting it invalidates */
	account: () => [...tmdbKeys.all, 'account'] as const,
	accountDetails: () => [...tmdbKeys.account(), 'details'] as const,
	recommended: (mediaType: MediaType) => [...tmdbKeys.account(), 'recommended', mediaType] as const,
	recommendedByKeyword: (mediaType: MediaType) =>
		[...tmdbKeys.recommended(mediaType), 'keywords'] as const,
	series: (tmdbId: number) => [...tmdbKeys.all, 'series', tmdbId] as const,
	movie: (tmdbId: number) => [...tmdbKeys.all, 'movie', tmdbId] as const,
	seriesRecommendations: (tmdbId: number) =>
		[...tmdbKeys.series(tmdbId), 'recommendations'] as const,
	movieRecommendations: (tmdbId: number) => [...tmdbKeys.movie(tmdbId), 'recommendations'] as const,
	person: (personId: number) => [...tmdbKeys.all, 'person', personId] as const,
	search: (query: string) => [...tmdbKeys.all, 'search', query] as const,
	network: (networkId: number | undefined) =>
		[...tmdbKeys.all, 'network', networkId ?? null] as const,
	company: (companyId: number) => [...tmdbKeys.all, 'company', companyId] as const,
	companyMovies: (companyId: number | undefined) =>
		[...tmdbKeys.all, 'company', companyId ?? null, 'movies'] as const,
	list: (listId: number | undefined) => [...tmdbKeys.all, 'list', listId ?? null] as const
};

export const tmdbQueries = {
	trending: (mediaType: MediaType) =>
		queryOptions({
			queryKey: tmdbKeys.trending(mediaType),
			queryFn: () =>
				mediaType === 'series' ? tmdbApi.getTrendingSeries() : tmdbApi.getTrendingMovies(),
			staleTime: HOUR
		}),
	upcomingSeries: () =>
		queryOptions({
			queryKey: tmdbKeys.upcoming('series'),
			queryFn: () => tmdbApi.getUpcomingSeries(),
			staleTime: HOUR
		}),
	upcomingMovies: () =>
		queryOptions({
			queryKey: tmdbKeys.upcoming('movie'),
			queryFn: () => tmdbApi.getUpcomingMovies(),
			staleTime: HOUR
		}),
	nowStreaming: () =>
		queryOptions({
			queryKey: tmdbKeys.nowStreaming(),
			queryFn: () => tmdbApi.getNowStreamingSeries(),
			staleTime: HOUR
		}),
	digitalReleases: () =>
		queryOptions({
			queryKey: tmdbKeys.digitalReleases(),
			queryFn: () => tmdbApi.getDigitalMovieReleases(),
			staleTime: HOUR
		}),
	/** The TMDB account the user connected, if any */
	accountDetails: () =>
		queryOptions({
			queryKey: tmdbKeys.accountDetails(),
			queryFn: async () => (await legacyTmdbApi.getAccountDetails()) ?? null,
			staleTime: HOUR
		}),
	/** Recommendations for the account, by genre; empty without an account */
	recommendedSeries: () =>
		queryOptions({
			queryKey: tmdbKeys.recommended('series'),
			queryFn: () => tmdbApi4.getRecommendedSeries(),
			staleTime: HOUR
		}),
	recommendedMovies: () =>
		queryOptions({
			queryKey: tmdbKeys.recommended('movie'),
			queryFn: () => tmdbApi4.getRecommendedMovies(),
			staleTime: HOUR
		}),
	/** The most popular recommendations for the account, grouped by the keywords they share */
	recommendedSeriesByKeyword: () =>
		queryOptions({
			queryKey: tmdbKeys.recommendedByKeyword('series'),
			queryFn: async () => {
				const { mostPopular } = await queryClient.query(tmdbQueries.recommendedSeries());
				return groupByKeyword(
					await Promise.all(
						mostPopular.slice(0, KEYWORD_SAMPLE_SIZE).map((item) =>
							tmdbApi.v3
								.tvSeriesKeywords(item.id ?? 0)
								.then((r) => ({ item, keywords: r.data.results ?? [] }))
								// one failed title must not drop every keyword row
								.catch(() => ({ item, keywords: [] }))
						)
					)
				);
			},
			staleTime: HOUR
		}),
	recommendedMoviesByKeyword: () =>
		queryOptions({
			queryKey: tmdbKeys.recommendedByKeyword('movie'),
			queryFn: async () => {
				const { mostPopular } = await queryClient.query(tmdbQueries.recommendedMovies());
				return groupByKeyword(
					await Promise.all(
						mostPopular.slice(0, KEYWORD_SAMPLE_SIZE).map((item) =>
							tmdbApi.v3
								.movieKeywords(String(item.id))
								.then((r) => ({ item, keywords: r.data.keywords ?? [] }))
								// one failed title must not drop every keyword row
								.catch(() => ({ item, keywords: [] }))
						)
					)
				);
			},
			staleTime: HOUR
		}),
	/** The full document, with videos, credits and images */
	series: (tmdbId: number) =>
		queryOptions({
			queryKey: tmdbKeys.series(tmdbId),
			queryFn: () => tmdbApi.getSeriesFull(tmdbId),
			staleTime: HOUR
		}),
	movie: (tmdbId: number) =>
		queryOptions({
			queryKey: tmdbKeys.movie(tmdbId),
			queryFn: () => tmdbApi.getMovieFull(tmdbId),
			staleTime: HOUR
		}),
	seriesRecommendations: (tmdbId: number) =>
		queryOptions({
			queryKey: tmdbKeys.seriesRecommendations(tmdbId),
			queryFn: () => tmdbApi.v3.tvSeriesRecommendations(tmdbId).then((r) => r.data.results ?? []),
			staleTime: HOUR
		}),
	movieRecommendations: (tmdbId: number) =>
		queryOptions({
			queryKey: tmdbKeys.movieRecommendations(tmdbId),
			queryFn: () =>
				tmdbApi.v3.movieRecommendations(tmdbId).then((r) => (r.data as any).results ?? []),
			staleTime: HOUR
		}),
	/** The person with their images, credits and external ids */
	person: (personId: number) =>
		queryOptions({
			queryKey: tmdbKeys.person(personId),
			queryFn: () => tmdbApi.getPerson(personId).then((person) => person as TmdbPersonFull),
			staleTime: HOUR
		}),
	/** Movies, series and people */
	search: (query: string) =>
		queryOptions({
			queryKey: tmdbKeys.search(query),
			queryFn: () => tmdbApi.v3.searchMulti({ query }).then((r) => r.data.results ?? []),
			enabled: !!query,
			staleTime: HOUR
		}),
	/** The series of a network; nothing for a network TMDB does not know */
	network: (networkId: number | undefined) => ({
		...pagedQueryOptions({
			queryKey: tmdbKeys.network(networkId),
			queryFn: (page) =>
				tmdbApi.v3.discoverTv({ with_networks: networkId, page }).then((r) => r.data.results ?? [])
		}),
		enabled: networkId !== undefined,
		staleTime: HOUR
	}),
	company: (companyId: number) =>
		queryOptions({
			queryKey: tmdbKeys.company(companyId),
			queryFn: () => tmdbApi.v3.companyDetails(companyId).then((r) => r.data),
			staleTime: HOUR
		}),
	/** The movies of a production company */
	companyMovies: (companyId: number | undefined) => ({
		...pagedQueryOptions({
			queryKey: tmdbKeys.companyMovies(companyId),
			queryFn: (page) =>
				tmdbApi.v3
					.discoverMovie({ with_companies: String(companyId), page })
					.then((r) => r.data.results ?? [])
		}),
		enabled: companyId !== undefined,
		staleTime: HOUR
	}),
	/** The titles of a TMDB list */
	list: (listId: number | undefined) => ({
		...pagedQueryOptions({
			queryKey: tmdbKeys.list(listId),
			queryFn: (page) =>
				tmdbApi.v3.listDetails(listId ?? 0, { page }).then((r) => r.data.items ?? [])
		}),
		enabled: listId !== undefined,
		staleTime: HOUR
	})
};

/** The first step of connecting a TMDB account: a token for the user to approve on TMDB */
export const requestTmdbToken = () => legacyTmdbApi.getConnectAccountLink();

/** The second step, once the user approved the token */
export const requestTmdbAccessToken = (requestToken: string) =>
	legacyTmdbApi.getAccountAccessToken(requestToken);

/** Saves the account to the user, or removes it with empty ids */
export async function setTmdbAccount(account: { userId: string; sessionId: string }) {
	const error = await user.updateUser((current) => ({
		...current,
		settings: { ...current.settings, tmdb: account }
	}));
	if (error) throw error;
	await invalidate(tmdbKeys.account());
}
