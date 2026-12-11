import type {
	IndexerDto,
	SaveQualityProfileDto,
	SearchSettingsDto
} from '$lib/apis/reiverr/reiverr.openapi';
import { reiverrApi } from '$lib/stores/user.store';
import { queryOptions } from '@tanstack/svelte-query';
import { invalidate, queryClient } from './query-client';

export const indexersKeys = {
	all: ['indexers'] as const,
	list: () => [...indexersKeys.all, 'list'] as const,
	searchSettings: () => [...indexersKeys.all, 'search-settings'] as const,
	qualityProfiles: () => [...indexersKeys.all, 'quality-profiles'] as const,
	seriesReleases: (tmdbId: string, season: number, episode: number | undefined) =>
		[...indexersKeys.all, 'releases', 'series', tmdbId, season, episode ?? null] as const,
	movieReleases: (tmdbId: string) => [...indexersKeys.all, 'releases', 'movie', tmdbId] as const
};

export const indexersQueries = {
	list: () =>
		queryOptions({
			queryKey: indexersKeys.list(),
			queryFn: () => reiverrApi.indexers.getIndexers().then((r) => r.data.indexers)
		}),
	/** Which searches of a series keep only the releases named after it */
	searchSettings: () =>
		queryOptions({
			queryKey: indexersKeys.searchSettings(),
			queryFn: () => reiverrApi.indexers.getSearchSettings().then((r) => r.data)
		}),
	/** The quality profiles the admins made, which every user selects among */
	qualityProfiles: () =>
		queryOptions({
			queryKey: indexersKeys.qualityProfiles(),
			queryFn: () => reiverrApi.indexers.getQualityProfiles().then((r) => r.data)
		}),
	/** What the indexers have for the episode, or the season packs without one; searched again on every view */
	seriesReleases: (tmdbId: string, season: number, episode: number | undefined) =>
		queryOptions({
			queryKey: indexersKeys.seriesReleases(tmdbId, season, episode),
			queryFn: () =>
				reiverrApi.indexers.searchSeriesReleases(tmdbId, { season, episode }).then((r) => r.data),
			staleTime: 0
		}),
	/** What the indexers have for the movie; searched again on every view */
	movieReleases: (tmdbId: string) =>
		queryOptions({
			queryKey: indexersKeys.movieReleases(tmdbId),
			queryFn: () => reiverrApi.indexers.searchMovieReleases(tmdbId).then((r) => r.data),
			staleTime: 0
		})
};

export async function updateIndexers(indexers: IndexerDto[]) {
	await reiverrApi.indexers.updateIndexers({ indexers });
	await invalidate(indexersKeys.list());
}

export async function updateSearchSettings(settings: SearchSettingsDto) {
	const saved = await reiverrApi.indexers.updateSearchSettings(settings).then((r) => r.data);
	queryClient.setQueryData(indexersKeys.searchSettings(), saved);
	return saved;
}

export async function createQualityProfile(qualityProfile: SaveQualityProfileDto) {
	await reiverrApi.indexers.createQualityProfile(qualityProfile);
	await invalidate(indexersKeys.qualityProfiles());
}

export async function updateQualityProfile(id: string, qualityProfile: SaveQualityProfileDto) {
	await reiverrApi.indexers.updateQualityProfile(id, qualityProfile);
	await invalidate(indexersKeys.qualityProfiles());
}

export async function deleteQualityProfile(id: string) {
	await reiverrApi.indexers.deleteQualityProfile(id);
	await invalidate(indexersKeys.qualityProfiles());
}
