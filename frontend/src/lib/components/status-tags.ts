import type {
	FulfilmentStatusDto,
	MediaFileDto,
	MediaRequestDto,
	QualityProfileDto,
	RequestSourceDto,
	TorrentItemDto
} from '$lib/apis/reiverr/reiverr.openapi';
import { progressOf, type TorrentDto } from '$lib/queries/downloads.queries';
import { releaseOf } from '$lib/request-status';
import {
	Check,
	Clock,
	Download,
	Enter,
	ExclamationTriangle,
	File,
	MagnifyingGlass,
	Pause,
	QuestionMarkCircled,
	Trash,
	Update
} from 'radix-icons-svelte';
import type { IconComponent } from '$lib/components/icon.type';

/** What the tags of an episode or a movie are made from */
type StatusTagsInput = {
	request?: MediaRequestDto;
	/** The source of the request: the release, the quality profile or the file the user picked for it */
	source?: RequestSourceDto;
	/** The quality profile of the source, when it is one and known: its first resolution words the wait */
	qualityProfile?: QualityProfileDto;
	/** The source is the season's, where a quality profile selects a season pack */
	isSeasonSource?: boolean;
	/**
	 * When what a quality profile source selects a release of comes out, by TMDB: the episode or the
	 * movie, or the last episode of the season for a season pack. Only words the tag of a request
	 * that waits
	 */
	airDate?: string;
	fulfilment?: FulfilmentStatusDto;
	/** The files of the episode or the movie */
	files: MediaFileDto[];
	/** The torrent the request downloads from, or without a request the one that downloads for someone else */
	torrent?: TorrentDto;
	/** The torrent item of the episode or the movie in it */
	torrentItem?: TorrentItemDto;
	/** Without a request: download ahead requests the episode when the user gets to it */
	automatic?: boolean;
};

/** A tag of the status of an episode or a movie */
export type StatusTag = {
	/** What it says at full size */
	label: string;
	/** What it says next to its icon when collapsed: without it, the icon alone */
	shortLabel?: string;
	/** The failure as the server words it, for where there is room */
	detail?: string;
	icon: IconComponent;
	type: 'default' | 'secondary' | 'progress' | 'error';
};

/**
 * The tags of an episode or a movie. The primary one is of its request: the
 * download, what failed, or how the request stands. The secondary one is of
 * its files, and collapses next to a primary one.
 */
export type MediaStatusTags = {
	primary?: StatusTag;
	secondary?: StatusTag;
};

function formatTimeUntil(date: string): string {
	const hours = Math.max(1, Math.ceil((new Date(date).getTime() - Date.now()) / 3_600_000));

	return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

const FULFILMENT_ERRORS: Record<NonNullable<FulfilmentStatusDto['error']>, string> = {
	'import-failed': 'Import failed',
	'file-not-in-library': 'File missing',
	'file-not-of-media': 'Wrong file',
	'over-quota': 'Over quota',
	'disk-full': 'Disk full'
};

/** How far the download of a torrent item is, or what keeps the torrent from giving its file */
function getDownloadTag(torrent?: TorrentDto, torrentItem?: TorrentItemDto): StatusTag {
	switch (torrentItem?.status) {
		case 'failed':
			return {
				label: 'Download failed',
				detail: torrentItem.error,
				icon: ExclamationTriangle,
				type: 'error'
			};
		case 'no-match':
			return {
				label: 'Not in torrent',
				detail: torrentItem.error,
				icon: ExclamationTriangle,
				type: 'error'
			};
		case 'complete':
			return { label: 'Importing', icon: Enter, type: 'progress' };
		case 'downloading': {
			const percent = `${Math.floor(progressOf(torrentItem) * 100)}%`;

			return torrent?.peers === 0
				? { label: `Stalled ${percent}`, shortLabel: percent, icon: Pause, type: 'progress' }
				: {
						label: `Downloading ${percent}`,
						shortLabel: percent,
						icon: Download,
						type: 'progress'
					};
		}
		default:
			// The rows say the file is wanted, and the engine has yet to say how far it is
			return { label: 'Starting', icon: Update, type: 'progress' };
	}
}

const WEEK = 7 * 24 * 3_600_000;

/**
 * How a request stands whose quality profile has selected no release: the search is yet to run,
 * a better release is waited for, or nothing is accepted, which the air date puts into words
 */
function getWaitingTag({
	request,
	source,
	qualityProfile,
	isSeasonSource,
	airDate
}: StatusTagsInput): StatusTag {
	const qualityProfileRelease = source?.qualityProfileRelease;
	if (!qualityProfileRelease?.searchedAt)
		return { label: 'Searching', icon: MagnifyingGlass, type: 'progress' };

	if (
		qualityProfileRelease.waitUntil &&
		new Date(qualityProfileRelease.waitUntil).getTime() > Date.now()
	) {
		const until = formatTimeUntil(qualityProfileRelease.waitUntil);

		return {
			label: qualityProfile
				? `Waiting for ${qualityProfile.resolutions[0]}p · ${until}`
				: `Waiting · ${until}`,
			shortLabel: until,
			icon: Clock,
			type: 'default'
		};
	}

	const sinceAired = airDate ? Date.now() - new Date(airDate).getTime() : undefined;
	if (airDate && sinceAired !== undefined && sinceAired < 0 && !isSeasonSource) {
		const until = formatTimeUntil(airDate);
		const verb = request?.mediaType === 'movie' ? 'Out' : 'Airs';

		return { label: `${verb} in ${until}`, shortLabel: until, icon: Clock, type: 'secondary' };
	}
	// The date of a movie is of its release in cinemas, which the releases follow by months
	if (sinceAired !== undefined && sinceAired > WEEK && request?.mediaType !== 'movie') {
		return { label: 'No match', icon: ExclamationTriangle, type: 'error' };
	}

	return {
		label: isSeasonSource ? 'Waiting for a season pack' : 'Waiting for release',
		icon: Clock,
		type: 'default'
	};
}

/** The download, then what failed, then how the request stands */
function getPrimaryTag(input: StatusTagsInput): StatusTag | undefined {
	const { request, source, fulfilment, torrent, torrentItem, automatic } = input;

	if (!request) {
		// What downloads for someone else ends up on disk for everyone
		if (torrentItem) return getDownloadTag(torrent, torrentItem);

		return automatic ? { label: 'Automatic', icon: Clock, type: 'secondary' } : undefined;
	}

	switch (fulfilment?.status) {
		case 'downloading':
			return getDownloadTag(torrent, torrentItem);
		case 'pending':
			return { label: 'Starting', icon: Update, type: 'progress' };
		case 'failed':
			return {
				label: fulfilment.error ? FULFILMENT_ERRORS[fulfilment.error] : 'Failed',
				detail: fulfilment.errorMessage,
				icon: ExclamationTriangle,
				type: 'error'
			};
		case 'fulfilled':
			return { label: 'Fulfilled', icon: Check, type: 'default' };
	}

	if (!request.approved) return { label: 'Waiting for approval', icon: Clock, type: 'default' };
	if (!source) return { label: 'No source', icon: QuestionMarkCircled, type: 'default' };
	if (source?.qualityProfileId && !releaseOf(source)) return getWaitingTag(input);

	return undefined;
}

/** What is on disk for a request that does not have its file: a file that stays, else when the cleanup deletes the last ones */
function getSecondaryTag({ fulfilment, files }: StatusTagsInput): StatusTag | undefined {
	if (fulfilment?.status === 'fulfilled' || !files.length) return undefined;

	// No request of anyone keeps a file from the next cleanup
	const cleanupAt = files.every((file) => file.cleanupAt) ? files[0]?.cleanupAt : undefined;
	// A file stays: it was found on disk, or a request of anyone holds it
	if (!cleanupAt) return { label: 'On disk', icon: File, type: 'secondary' };

	const until = formatTimeUntil(cleanupAt);

	return { label: `Deleted in ${until}`, shortLabel: until, icon: Trash, type: 'error' };
}

export function getStatusTags(input: StatusTagsInput): MediaStatusTags {
	return { primary: getPrimaryTag(input), secondary: getSecondaryTag(input) };
}
