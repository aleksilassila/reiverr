import type { QualityProfileDto, ReleaseDto } from '$lib/apis/reiverr/reiverr.openapi';
import { formatSize } from '$lib/utils';

/** The resolutions a quality profile can accept, the highest first */
export const RESOLUTIONS = [2160, 1080, 720, 480];

/** The kind of target a source and the search for its releases are for. A season is searched for its season packs */
export type TargetKind = 'season' | 'episode' | 'movie';

/**
 * What a quality profile accepts, in a line
 *
 * @example
 * '1080p, 720p · H.264 only · episodes up to 4 GB · movies up to 15 GB'
 */
export function describeQualityProfile(qualityProfile: QualityProfileDto): string {
	const { resolutions, codec, acceptsHdr, maxEpisodeBytes, maxMovieBytes } = qualityProfile;

	return [
		resolutions.map((resolution) => `${resolution}p`).join(', '),
		codec === 'h264' ? 'H.264 only' : null,
		acceptsHdr ? 'HDR accepted' : null,
		maxEpisodeBytes !== null ? `episodes up to ${formatSize(maxEpisodeBytes)}` : null,
		maxMovieBytes !== null ? `movies up to ${formatSize(maxMovieBytes)}` : null
	]
		.filter(Boolean)
		.join(' · ');
}

/**
 * What a quality profile would do with the releases of a search, in a line, from the verdicts
 * the server gives with them
 *
 * @param target what the releases are of: a season is searched for its season packs
 * @param notAired TMDB's dates say the episode, or the season as a whole, has not aired. Only words the line
 */
export function describeSelection(
	qualityProfile: QualityProfileDto,
	releases: ReleaseDto[],
	target: TargetKind,
	notAired: boolean
): string {
	const verdictOf = (release: ReleaseDto) =>
		release.verdicts.find((verdict) => verdict.qualityProfileId === qualityProfile.id);

	const selected = releases.find((release) => verdictOf(release)?.selected);
	if (selected) return `Would select ${selected.title}`;
	if (releases.some((release) => verdictOf(release)?.accepted)) {
		return `Waits for a ${qualityProfile.resolutions[0]}p release before it selects a lesser one`;
	}
	if (notAired) {
		return target === 'season'
			? 'Waits for a season pack, which usually comes once the season has aired'
			: 'Waits for a release after the episode airs';
	}

	return target === 'season'
		? 'Accepts no season pack yet: waits for one'
		: 'Accepts no release yet: waits for one';
}
