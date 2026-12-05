import type { LibrarySettingsDto } from '$lib/apis/reiverr/reiverr.openapi';
import { reiverrApi } from '$lib/stores/user.store';
import { queryOptions, skipToken } from '@tanstack/svelte-query';
import { queryClient, type MediaType } from './query-client';

export const libraryKeys = {
	/** Everything of the library: what a change on the server's files invalidates */
	all: ['library'] as const,
	settings: () => [...libraryKeys.all, 'settings'] as const,
	/** Every file list of a title: what a change of its files invalidates */
	files: (mediaType: MediaType, tmdbId: string) =>
		[...libraryKeys.all, 'files', mediaType, tmdbId] as const,
	/** The media files of a title: its files in the index, which the request views read */
	mediaFiles: (mediaType: MediaType, tmdbId: string) =>
		[...libraryKeys.files(mediaType, tmdbId), 'index'] as const,
	episodeFiles: (tmdbId: string, season: number, episode: number | undefined) =>
		[...libraryKeys.files('series', tmdbId), season, episode ?? null] as const
};

export const libraryQueries = {
	/** The library folders, the cleanup schedule and the disk limit */
	settings: () =>
		queryOptions({
			queryKey: libraryKeys.settings(),
			queryFn: () => reiverrApi.library.getLibrarySettings().then((r) => r.data)
		}),
	/** The files of the series in the index, whether or not they are on disk now, each with when the cleanup deletes it */
	seriesMediaFiles: (tmdbId: string) =>
		queryOptions({
			queryKey: libraryKeys.mediaFiles('series', tmdbId),
			queryFn: () => reiverrApi.library.getSeriesMediaFiles(tmdbId).then((r) => r.data)
		}),
	/** The files of the movie in the index, whether or not they are on disk now, each with when the cleanup deletes it */
	movieMediaFiles: (tmdbId: string) =>
		queryOptions({
			queryKey: libraryKeys.mediaFiles('movie', tmdbId),
			queryFn: () => reiverrApi.library.getMovieMediaFiles(tmdbId).then((r) => r.data)
		}),
	/** The files of the episode on disk, with their subtitles, for the player; nothing without an episode */
	episodeFiles: (tmdbId: string, season: number, episode: number | undefined) =>
		queryOptions({
			queryKey: libraryKeys.episodeFiles(tmdbId, season, episode),
			queryFn:
				episode === undefined
					? skipToken
					: () => reiverrApi.library.getEpisodeFiles(tmdbId, season, episode).then((r) => r.data)
		}),
	/** The files of the movie on disk, with their subtitles, for the player */
	movieFiles: (tmdbId: string) =>
		queryOptions({
			queryKey: libraryKeys.files('movie', tmdbId),
			queryFn: () => reiverrApi.library.getMovieFiles(tmdbId).then((r) => r.data)
		})
};

/** With `force`, the indexed files of a removed folder are forgotten */
export async function updateLibrarySettings(settings: LibrarySettingsDto, force = false) {
	const saved = await reiverrApi.library
		.updateLibrarySettings(settings, force ? { force } : undefined)
		.then((r) => r.data);
	queryClient.setQueryData(libraryKeys.settings(), saved);
	return saved;
}
