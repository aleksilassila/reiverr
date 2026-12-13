import type {
	MediaRequestDto,
	MovieRequestsDto,
	QualityProfileDto,
	TmdbMovieFull
} from '$lib/apis/reiverr/reiverr.openapi';
import { describe, expect, it } from 'vitest';
import { getMovieRequestStatus } from './movie-status';

const HOUR = 3_600_000;
const fromNow = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

/** The tag of a requested movie whose quality profile has searched and selected no release, by the release date of the movie */
const waitingTagOf = (releaseDate: string | undefined) =>
	getMovieRequestStatus({
		requests: {
			request: { mediaType: 'movie', approved: true } as MediaRequestDto,
			rule: { keepWatchedHours: null },
			source: {
				qualityProfileId: 'hd',
				qualityProfileRelease: { searchedAt: fromNow(-1), rejectedInfoHashes: [] }
			}
		} as MovieRequestsDto,
		mediaFiles: [],
		qualityProfiles: [{ id: 'hd', name: 'HD', resolutions: [1080, 720] } as QualityProfileDto],
		tmdbMovie: { release_date: releaseDate } as TmdbMovieFull
	}).tags.primary;

describe('getMovieRequestStatus', () => {
	it('says when a movie that waits for a release is out', () => {
		expect(waitingTagOf(fromNow(47))).toMatchObject({ label: 'Out in 47h', type: 'secondary' });
	});

	it('waits for a release of a movie however long it has been out: the date is of the cinemas', () => {
		expect(waitingTagOf(fromNow(-8 * 24))).toMatchObject({
			label: 'Waiting for release',
			type: 'default'
		});
		expect(waitingTagOf(fromNow(-400 * 24))).toMatchObject({ label: 'Waiting for release' });
		expect(waitingTagOf(undefined)).toMatchObject({ label: 'Waiting for release' });
	});
});
