import type {
	EpisodeRefDto,
	MediaFileDto,
	QualityProfileDto,
	SeriesUserDataDto,
	TmdbSeriesFull
} from '$lib/apis/reiverr/reiverr.openapi';
import { getStatusTags, type MediaStatusTags } from '$lib/components/status-tags';
import type { TitleTorrents } from '$lib/queries/downloads.queries';
import { episodeKey, type SeriesRequests } from '$lib/queries/requests.queries';
import { findDownload, hasSource, heldFileOf, releaseOf, torrentItemOf } from '$lib/request-status';

/** The documents of a series the request views read, each as far as it has loaded */
export type SeriesData = {
	/** The requests of the user, with how each is fulfilled */
	requests?: SeriesRequests;
	/** The files of the series in the index */
	mediaFiles?: MediaFileDto[];
	torrents?: TitleTorrents;
	/** For the name of the quality profile of a source, and what a request under it waits for */
	qualityProfiles?: QualityProfileDto[];
	/** For the air dates, which word the tag of a request that waits for a release */
	tmdbSeries?: TmdbSeriesFull;
};

export type EpisodeRequestStatus = {
	requested: boolean;
	/** The keep settings leave the request alone once the episode is watched */
	pinned: boolean;
	/** Without a request: the keep settings would delete one as it is made, so it is made pinned */
	pinnedWhenRequested: boolean;
	onDisk: boolean;
	/** The torrent of the request, or else the selected one: the episode's own, or the season pack */
	infoHash?: string;
	/** The name of that torrent, or of the file selected for the episode, else of the quality profile that is to select a release */
	sourceName?: string;
	/** The name is of the season pack, which was not selected for this episode, or of a quality profile that has selected nothing yet */
	sourceDimmed: boolean;
	tags: MediaStatusTags;
};

/**
 * When what the source of an episode gets a release of comes out, by TMDB's dates: the episode,
 * or for the source of its season the last episode of the season, as a season pack follows it.
 * Nothing when a date is missing
 */
function getAirDate(
	tmdbSeries: TmdbSeriesFull | undefined,
	season: number,
	episode: number,
	isSeasonSource: boolean
): string | undefined {
	const episodes = tmdbSeries?.seasons?.find((s) => s.season_number === season)?.episodes ?? [];
	if (!isSeasonSource) return episodes.find((e) => e.episode_number === episode)?.air_date;

	const airDates = episodes.map((e) => e.air_date ?? '');

	return airDates.length && airDates.every(Boolean) ? airDates.sort().pop() : undefined;
}

/** @param watched whether the user has watched the episode, which download ahead goes by */
export function getEpisodeRequestStatus(
	data: SeriesData,
	season: number,
	episode: number,
	watched: boolean
): EpisodeRequestStatus {
	const key = episodeKey(season, episode);
	const request = data.requests?.requests.get(key);
	const fulfilment = request && data.requests?.fulfilments.get(request.id);
	const files = (data.mediaFiles ?? []).filter(
		(file) => file.season === season && file.episodes.includes(episode)
	);
	const own = data.requests?.sources.get(key);
	const seasonPack = data.requests?.sources.get(episodeKey(season, 0));
	const selected = own ?? seasonPack;
	// A request that has its file keeps its torrent when another one is selected
	const infoHash =
		heldFileOf(fulfilment, data.mediaFiles)?.infoHash ?? releaseOf(selected)?.infoHash;
	const torrent = infoHash ? data.torrents?.get(infoHash) : undefined;
	const release = releaseOf(selected)?.infoHash === infoHash ? releaseOf(selected) : undefined;
	const qualityProfile = data.qualityProfiles?.find(({ id }) => id === selected?.qualityProfileId);
	const file = own?.mediaFileId
		? data.mediaFiles?.find((file) => file.id === own.mediaFileId)
		: undefined;

	// Without a request, the episode may download for someone else
	const download = request
		? { torrent, torrentItem: torrentItemOf(torrent, season, episode) }
		: findDownload(data.torrents, season, episode);
	// Download ahead requests the unwatched episodes that have a source as the user gets to them
	const automatic =
		!request && !watched && data.requests?.rule.keepNext != null && hasSource(selected);
	const sourceName = torrent?.title ?? release?.title ?? file?.fileName;
	const isSeasonPack = !own && !!infoHash && infoHash === releaseOf(seasonPack)?.infoHash;

	return {
		requested: !!request,
		pinned: !!request?.pinned,
		pinnedWhenRequested: !request && data.requests?.ruleEffects.get(key) === 'deleted',
		onDisk: files.length > 0,
		infoHash,
		sourceName: sourceName ?? qualityProfile?.name,
		sourceDimmed: isSeasonPack || !sourceName,
		tags: getStatusTags({
			request,
			source: selected,
			qualityProfile,
			isSeasonSource: !own,
			airDate: getAirDate(data.tmdbSeries, season, episode, !own),
			fulfilment,
			files,
			...download,
			automatic
		})
	};
}

/**
 * What selecting the episode in a request view asks for, so that the selection always does
 * something: a pinned request is unpinned; a request download ahead would make again is pinned
 * in place of deleted; and an episode whose request the keep settings would delete as it is made
 * is requested pinned
 */
export function getEpisodeToggle(
	requests: SeriesRequests | undefined,
	season: number,
	episode: number
): { episodes: EpisodeRefDto[]; requested: boolean; pinned?: boolean } {
	const key = episodeKey(season, episode);
	const request = requests?.requests.get(key);
	const ruleEffect = requests?.ruleEffects.get(key);
	const episodes = [{ season, episode }];

	if (request?.pinned) return { episodes, requested: true, pinned: false };
	if (request && ruleEffect === 'requested') return { episodes, requested: true, pinned: true };
	if (request) return { episodes, requested: false };

	return { episodes, requested: true, pinned: ruleEffect === 'deleted' };
}

export type EpisodeUserData = {
	season: number;
	episode: number;
	watched: boolean;
	progress: number;
	upcoming: boolean;
};

/** The play state of every episode of the series, in season and episode order */
export function getEpisodeData(
	tmdbSeries?: TmdbSeriesFull,
	userData?: SeriesUserDataDto
): EpisodeUserData[] {
	const episodesData: EpisodeUserData[] = [];
	for (let season = 1; season <= (tmdbSeries?.number_of_seasons ?? 0); season++) {
		const s = tmdbSeries?.seasons?.find((s) => s.season_number === season);
		for (let episode = 1; episode <= (s?.episodes?.length ?? 0); episode++) {
			const ep = userData?.playStates?.find((p) => p.season === season && p.episode === episode);
			const upcoming = !s?.air_date || new Date(s.air_date) > new Date();

			episodesData.push({
				season,
				episode,
				watched: ep?.watched ?? false,
				progress: ep?.progress ?? 0,
				upcoming
			});
		}
	}

	return episodesData;
}
