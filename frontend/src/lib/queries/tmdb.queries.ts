import {
	tmdbApi as legacyTmdbApi,
	type TmdbPersonFull,
	type TmdbReview
} from '$lib/apis/tmdb/tmdb-api';
import { TmdbApiGenerated } from '$lib/apis/tmdb/tmdb-v3.openapi';
import { TMDB_API_KEY } from '$lib/constants';
import { tmdbApi, tmdbApi4, user } from '$lib/stores/user.store';
import { queryOptions } from '@tanstack/svelte-query';
import { get } from 'svelte/store';
import { invalidate, pagedQueryOptions, queryClient, type MediaType } from './query-client';

/** The backend's proxy caches TMDB for a day */
const HOUR = 3_600_000;

/** TMDB itself, for the account's ratings, which the proxy would cache for everyone */
const tmdbDirect = new TmdbApiGenerated({ headers: { Authorization: `Bearer ${TMDB_API_KEY}` } });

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
	v3Session: () => [...tmdbKeys.account(), 'v3-session'] as const,
	rating: (mediaType: MediaType, tmdbId: number) =>
		[...tmdbKeys.account(), 'rating', mediaType, tmdbId] as const,
	series: (tmdbId: number) => [...tmdbKeys.all, 'series', tmdbId] as const,
	movie: (tmdbId: number) => [...tmdbKeys.all, 'movie', tmdbId] as const,
	seriesRecommendations: (tmdbId: number) =>
		[...tmdbKeys.series(tmdbId), 'recommendations'] as const,
	movieRecommendations: (tmdbId: number) => [...tmdbKeys.movie(tmdbId), 'recommendations'] as const,
	reviews: (mediaType: MediaType, tmdbId: number) =>
		[
			...(mediaType === 'movie' ? tmdbKeys.movie(tmdbId) : tmdbKeys.series(tmdbId)),
			'reviews'
		] as const,
	person: (personId: number) => [...tmdbKeys.all, 'person', personId] as const,
	search: (query: string) => [...tmdbKeys.all, 'search', query] as const,
	network: (networkId: number | undefined) =>
		[...tmdbKeys.all, 'network', networkId ?? null] as const,
	company: (companyId: number) => [...tmdbKeys.all, 'company', companyId] as const,
	companyMovies: (companyId: number | undefined) =>
		[...tmdbKeys.all, 'company', companyId ?? null, 'movies'] as const,
	list: (listId: number | undefined) => [...tmdbKeys.all, 'list', listId ?? null] as const
};

/** The v3 session of the connected account, which the rating routes take in place of its v4 token */
const getV3Session = () =>
	queryClient.query({
		queryKey: tmdbKeys.v3Session(),
		queryFn: async () => {
			const response = await tmdbDirect.v3.authenticationCreateSessionFromV4Token({
				access_token: get(user)?.settings.tmdb.sessionId
			} as any);
			if (!response.data.session_id) throw new Error('TMDB did not create a session');
			return response.data.session_id;
		},
		// A session lasts until the account is disconnected
		staleTime: Infinity
	});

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
	/** The first page of the reviews on TMDB */
	reviews: (mediaType: MediaType, tmdbId: number) =>
		queryOptions({
			queryKey: tmdbKeys.reviews(mediaType, tmdbId),
			queryFn: async (): Promise<TmdbReview[]> => {
				const response =
					mediaType === 'movie'
						? await tmdbApi.v3.movieReviews(tmdbId)
						: await tmdbApi.v3.tvSeriesReviews(tmdbId);
				return response.data.results ?? [];
			},
			staleTime: HOUR
		}),
	/** The rating the account gave the title, 1 to 10, or null; for a connected account only */
	rating: (mediaType: MediaType, tmdbId: number) =>
		queryOptions({
			queryKey: tmdbKeys.rating(mediaType, tmdbId),
			queryFn: async () => {
				const session_id = await getV3Session();
				const response =
					mediaType === 'movie'
						? await tmdbDirect.v3.movieAccountStates(tmdbId, { session_id })
						: await tmdbDirect.v3.tvSeriesAccountStates(tmdbId, { session_id });
				// `rated` is false for a title without a rating
				const rated = response.data.rated as { value?: number } | false | undefined;
				return (rated && rated.value) || null;
			}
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

/** Rates the title on the connected TMDB account, or removes the rating with null */
export async function rateTitle(mediaType: MediaType, tmdbId: number, value: number | null) {
	const session_id = await getV3Session();
	if (value === null) {
		if (mediaType === 'movie') await tmdbDirect.v3.movieDeleteRating(tmdbId, { session_id });
		else await tmdbDirect.v3.tvSeriesDeleteRating(tmdbId, { session_id });
	} else {
		if (mediaType === 'movie')
			await tmdbDirect.v3.movieAddRating(tmdbId, { value } as any, { session_id });
		else await tmdbDirect.v3.tvSeriesAddRating(tmdbId, { value } as any, { session_id });
	}
	// Set rather than refetched: TMDB can serve the account states from before the write for a while
	queryClient.setQueryData(tmdbKeys.rating(mediaType, tmdbId), value);
}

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
