import type {
	MediaFileDto,
	MovieRequestsDto,
	QualityProfileDto,
	TmdbMovieFull
} from '$lib/apis/reiverr/reiverr.openapi';
import { getStatusTags, type MediaStatusTags } from '$lib/components/status-tags';
import type { TitleTorrents } from '$lib/queries/downloads.queries';
import { findDownload, heldFileOf, releaseOf, torrentItemOf } from '$lib/request-status';

/** The documents of a movie the request views read, each as far as it has loaded */
export type MovieData = {
	/** The request of the user, with how it is fulfilled */
	requests?: MovieRequestsDto;
	/** The files of the movie in the index */
	mediaFiles?: MediaFileDto[];
	torrents?: TitleTorrents;
	/** For the name of the quality profile of the source, and what a request under it waits for */
	qualityProfiles?: QualityProfileDto[];
	/** For the release date, which words the tag of a request that waits for a release */
	tmdbMovie?: TmdbMovieFull;
};

export type MovieRequestStatus = {
	requested: boolean;
	onDisk: boolean;
	/** The torrent of the request, or else the selected one */
	infoHash?: string;
	/** The name of that torrent, or of the file selected for the movie, else of the quality profile that is to select a release */
	sourceName?: string;
	tags: MediaStatusTags;
};

export function getMovieRequestStatus({
	requests,
	mediaFiles,
	torrents,
	qualityProfiles,
	tmdbMovie
}: MovieData): MovieRequestStatus {
	const selected = requests?.source;
	const fulfilment = requests?.fulfilment;
	const files = mediaFiles ?? [];
	// A request that has its file keeps its torrent when another one is selected
	const infoHash = heldFileOf(fulfilment, files)?.infoHash ?? releaseOf(selected)?.infoHash;
	const torrent = infoHash ? torrents?.get(infoHash) : undefined;
	const release = releaseOf(selected)?.infoHash === infoHash ? releaseOf(selected) : undefined;
	const qualityProfile = qualityProfiles?.find(({ id }) => id === selected?.qualityProfileId);
	const file = selected?.mediaFileId
		? files.find((file) => file.id === selected.mediaFileId)
		: undefined;
	// Without a request, the movie may download for someone else
	const download = requests?.request
		? { torrent, torrentItem: torrentItemOf(torrent, 0, 0) }
		: findDownload(torrents, 0, 0);

	return {
		requested: !!requests?.request,
		onDisk: files.length > 0,
		infoHash,
		sourceName: torrent?.title ?? release?.title ?? file?.fileName ?? qualityProfile?.name,
		tags: getStatusTags({
			request: requests?.request,
			source: selected,
			qualityProfile,
			airDate: tmdbMovie?.release_date || undefined,
			fulfilment,
			files,
			...download
		})
	};
}
