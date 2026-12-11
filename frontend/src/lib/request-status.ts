import type {
	FulfilmentStatusDto,
	MediaFileDto,
	RequestSourceDto,
	SelectedReleaseDto,
	TorrentItemDto,
	TorrentWithItemsDto
} from '$lib/apis/reiverr/reiverr.openapi';
import {
	isRunning,
	progressOf,
	type TitleTorrents,
	type TorrentDto
} from '$lib/queries/downloads.queries';

/** The torrent item a torrent has for an episode, or for a movie with season and episode 0 */
export function torrentItemOf(
	torrent: TorrentWithItemsDto | undefined,
	season: number,
	episode: number
): TorrentItemDto | undefined {
	return torrent?.torrentItems.find(
		(torrentItem) => torrentItem.season === season && torrentItem.episode === episode
	);
}

/** A torrent that has data on the server, or that something is wanted of: selecting it downloads nothing anew */
const isOnServer = (torrent: TorrentDto) => torrent.downloadedBytes > 0 || isRunning(torrent);

/** The torrents of a title that are on the server, and the ones its files came from, by info hash */
export function getOnServer(
	torrents: TitleTorrents | undefined,
	files: { infoHash?: string }[] | undefined
): Set<string> {
	return new Set([
		...[...(torrents?.values() ?? [])].filter(isOnServer).map((torrent) => torrent.infoHash),
		...(files ?? []).flatMap((file) => (file.infoHash ? [file.infoHash] : []))
	]);
}

/** The torrent items that are on their way to the library */
const isDownloading = (torrentItem: TorrentItemDto) =>
	torrentItem.status === 'resolving' ||
	torrentItem.status === 'downloading' ||
	torrentItem.status === 'complete';

/** The torrent that downloads an episode, or a movie with season and episode 0, for anyone, with its torrent item: the one that is furthest */
export function findDownload(
	torrents: TitleTorrents | undefined,
	season: number,
	episode: number
): { torrent: TorrentDto; torrentItem: TorrentItemDto } | undefined {
	return [...(torrents?.values() ?? [])]
		.flatMap((torrent) => {
			const torrentItem = torrentItemOf(torrent, season, episode);
			return torrentItem && isDownloading(torrentItem) ? [{ torrent, torrentItem }] : [];
		})
		.sort((a, b) => progressOf(b.torrentItem) - progressOf(a.torrentItem))[0];
}

/** The release a source gives its requests: the one the user picked, or the one its quality profile selected, once it has */
export const releaseOf = (source: RequestSourceDto | undefined): SelectedReleaseDto | undefined =>
	source?.release ?? source?.qualityProfileRelease?.release;

/** The file a request has */
function heldFileOf(
	fulfilment: FulfilmentStatusDto | undefined,
	files: MediaFileDto[] | undefined
): MediaFileDto | undefined {
	return fulfilment?.mediaFileId
		? files?.find((file) => file.id === fulfilment.mediaFileId)
		: undefined;
}

/** The file a request keeps from another release than the one its source gives, which selecting a torrent or a file replaces */
export function keptFileOf(
	fulfilment: FulfilmentStatusDto | undefined,
	files: MediaFileDto[] | undefined,
	source: RequestSourceDto | undefined
): MediaFileDto | undefined {
	const file = heldFileOf(fulfilment, files);

	return file && file.infoHash !== releaseOf(source)?.infoHash ? file : undefined;
}

/** The torrent of a request: that of the file it has, which it keeps when another release is selected, else that of the release of its source */
export const torrentHashOf = (
	fulfilment: FulfilmentStatusDto | undefined,
	files: MediaFileDto[] | undefined,
	source: RequestSourceDto | undefined
): string | undefined => heldFileOf(fulfilment, files)?.infoHash ?? releaseOf(source)?.infoHash;
