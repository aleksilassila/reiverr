import { MediaType, Target } from '../common/common.dto.js';
import type { Release } from './indexers.service.js';
import {
  QualityProfileCodec,
  QualityProfileDto,
  QualityProfilePreference,
} from './quality-profile.dto.js';
import {
  chooseRelease,
  compareReleases,
  judgeRelease,
} from './quality-profile.utils.js';

const GB = 1024 ** 3;
const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-12-06T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * HOUR);

const SERIES = { mediaType: MediaType.Series, tmdbId: '100', season: 2 };
const EPISODE: Target = { ...SERIES, episode: 3 };
const SEASON_PACK: Target = { ...SERIES, episode: 0 };
const MOVIE: Target = {
  mediaType: MediaType.Movie,
  tmdbId: '200',
  season: 0,
  episode: 0,
};

const HD: QualityProfileDto = {
  id: 'hd',
  name: 'HD 1080p',
  resolutions: [1080, 720],
  prefer: QualityProfilePreference.Resolution,
  codec: QualityProfileCodec.Any,
  acceptsHdr: false,
  maxEpisodeBytes: 4 * GB,
  maxMovieBytes: 15 * GB,
  minSeeders: 5,
  indexerIds: null,
  rejectedWords: ['cam', 'hdcam', 'telesync', 'hdts'],
  waitHours: 6,
};
const COMPACT: QualityProfileDto = {
  ...HD,
  id: 'compact',
  name: 'Compact 720p',
  resolutions: [720, 480],
  prefer: QualityProfilePreference.Smallest,
  codec: QualityProfileCodec.H264,
  maxEpisodeBytes: 1 * GB,
  maxMovieBytes: 3 * GB,
  waitHours: 0,
};

const release = (title: string, fields: Partial<Release> = {}): Release => ({
  id: title,
  guid: title,
  title,
  peers: 0,
  seasons: [],
  episodes: [],
  isNamedAfterTitle: true,
  size: 1.9 * GB,
  seeders: 100,
  indexer: 'EZTV',
  indexerIds: ['eztv'],
  ...fields,
});

describe('judgeRelease', () => {
  it('accepts a release within every limit', () => {
    expect(
      judgeRelease(
        HD,
        release('Show.S02E03.1080p.WEB.h264-KITE'),
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: true });
  });

  it('rejects a release by a rejected word of its name, before its resolution', () => {
    expect(
      judgeRelease(
        HD,
        release('The.Long.Winter.2026.1080p.HDCAM.x264-NOGRP'),
        MOVIE,
        undefined,
      ),
    ).toEqual({ accepted: false, reason: 'Has the rejected word HDCAM' });
    expect(
      judgeRelease(
        HD,
        release('The.Long.Winter.2026.CAM.x264'),
        MOVIE,
        undefined,
      ),
    ).toEqual({ accepted: false, reason: 'Has the rejected word CAM' });
  });

  it('matches a rejected word against whole words only', () => {
    expect(
      judgeRelease(
        HD,
        release('Camelot.S02E03.1080p.WEB.h264'),
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: true });
  });

  it('rejects a resolution that is not accepted', () => {
    expect(
      judgeRelease(
        HD,
        release('Show.S02E03.2160p.WEB.h264-KITE'),
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: false, reason: '2160p is not accepted' });
  });

  it('rejects a release whose name has no resolution', () => {
    expect(
      judgeRelease(
        HD,
        release('Show.S02E03.WEB.h264-KITE'),
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: false, reason: 'No resolution in the name' });
  });

  it('rejects another codec when only H.264 is accepted, and takes a name without a codec for H.264', () => {
    expect(
      judgeRelease(
        COMPACT,
        release('Show.S02E03.720p.WEB.H265-MINX', { size: 0.5 * GB }),
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: false, reason: 'HEVC is not accepted' });
    expect(
      judgeRelease(
        COMPACT,
        release('Show S02E03 720p WEB', { size: 0.5 * GB }),
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: true });
    expect(
      judgeRelease(
        HD,
        release('Show.S02E03.1080p.WEB.H265-MINX'),
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: true });
  });

  it('rejects HDR unless it is accepted', () => {
    const hdr = release('Show.S02E03.1080p.WEB.DV.HDR.H265-FLUX');

    expect(judgeRelease(HD, hdr, EPISODE, undefined)).toEqual({
      accepted: false,
      reason: 'HDR is not accepted',
    });
    expect(
      judgeRelease({ ...HD, acceptsHdr: true }, hdr, EPISODE, undefined),
    ).toEqual({
      accepted: true,
    });
  });

  it('rejects a release that none of its indexers lists', () => {
    const qualityProfile = { ...HD, indexerIds: ['1337x'] };
    const title = 'Show.S02E03.1080p.WEB.h264-KITE';

    expect(
      judgeRelease(qualityProfile, release(title), EPISODE, undefined),
    ).toEqual({
      accepted: false,
      reason: 'EZTV is not used',
    });
    expect(
      judgeRelease(
        qualityProfile,
        release(title, { indexerIds: ['eztv', '1337x'] }),
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: true });
  });

  it('rejects too few seeders', () => {
    const title = 'Show.S02E03.1080p.WEB.h264-KITE';

    expect(
      judgeRelease(HD, release(title, { seeders: 4 }), EPISODE, undefined),
    ).toEqual({
      accepted: false,
      reason: '4 seeders, fewer than 5',
    });
    expect(
      judgeRelease(HD, release(title, { seeders: 1 }), EPISODE, undefined),
    ).toEqual({
      accepted: false,
      reason: '1 seeder, fewer than 5',
    });
    expect(
      judgeRelease(HD, release(title, { seeders: 5 }), EPISODE, undefined),
    ).toEqual({
      accepted: true,
    });
  });

  it('measures an episode and a movie by their limits', () => {
    expect(
      judgeRelease(
        HD,
        release('Show.S02E03.1080p.BluRay.REMUX', { size: 6.2 * GB }),
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: false, reason: '6.2 GB an episode, over 4 GB' });
    expect(
      judgeRelease(
        HD,
        release('Paper.Kites.2019.1080p.BluRay.x264-ROVERS', {
          size: 9.8 * GB,
        }),
        MOVIE,
        undefined,
      ),
    ).toEqual({ accepted: true });
    expect(
      judgeRelease(
        HD,
        release('Paper.Kites.2019.1080p.BluRay.REMUX', { size: 22 * GB }),
        MOVIE,
        undefined,
      ),
    ).toEqual({ accepted: false, reason: '22 GB, over 15 GB' });
    expect(
      judgeRelease(
        { ...HD, maxMovieBytes: null },
        release('Paper.Kites.2019.1080p.BluRay.REMUX', { size: 22 * GB }),
        MOVIE,
        undefined,
      ),
    ).toEqual({ accepted: true });
  });

  it('measures a season pack by its size divided by the episodes of its season', () => {
    const pack = release('Show.S01.1080p.BluRay.x264-ROVERS', {
      size: 14.4 * GB,
    });

    expect(judgeRelease(HD, pack, SEASON_PACK, 6)).toEqual({ accepted: true });
    expect(judgeRelease(HD, pack, SEASON_PACK, 3)).toEqual({
      accepted: false,
      reason: '4.8 GB an episode, over 4 GB',
    });
    // A season without episodes is measured whole
    expect(judgeRelease(HD, pack, SEASON_PACK, 0)).toEqual({
      accepted: false,
      reason: '14.4 GB an episode, over 4 GB',
    });
  });

  it('rejects a release without a size when the size is measured', () => {
    const sizeless = release('Show.S02E03.1080p.WEB.h264-KITE', { size: 0 });

    expect(judgeRelease(HD, sizeless, EPISODE, undefined)).toEqual({
      accepted: false,
      reason: 'The size is not known',
    });
    expect(
      judgeRelease(
        { ...HD, maxEpisodeBytes: null },
        sizeless,
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: true });
    expect(
      judgeRelease(
        {
          ...HD,
          maxEpisodeBytes: null,
          prefer: QualityProfilePreference.Smallest,
        },
        sizeless,
        EPISODE,
        undefined,
      ),
    ).toEqual({ accepted: false, reason: 'The size is not known' });
  });
});

describe('compareReleases', () => {
  const small720 = release('Show.S02E03.720p.WEB.h264-KITE', {
    size: 0.9 * GB,
    seeders: 240,
  });
  const big1080 = release('Show.S02E03.1080p.WEB.h264-KITE', {
    size: 1.9 * GB,
    seeders: 410,
  });
  const small1080 = release('Show.S02E03.1080p.WEB.H265-MINX', {
    size: 0.7 * GB,
    seeders: 150,
  });
  const releases = [small720, big1080, small1080];
  const ordered = (prefer: QualityProfilePreference) =>
    [...releases].sort(compareReleases({ ...HD, prefer }));

  it('prefers the highest resolution, then the most seeders', () => {
    expect(ordered(QualityProfilePreference.Resolution)).toEqual([
      big1080,
      small1080,
      small720,
    ]);
  });

  it('prefers the smallest', () => {
    expect(ordered(QualityProfilePreference.Smallest)).toEqual([
      small1080,
      small720,
      big1080,
    ]);
  });

  it('prefers the most seeders', () => {
    expect(ordered(QualityProfilePreference.Seeders)).toEqual([
      big1080,
      small720,
      small1080,
    ]);
  });
});

describe('chooseRelease', () => {
  const hd720 = (publishedAt?: Date) =>
    release('The.Long.Winter.2026.720p.WEB-DL.H264-KITE', {
      size: 2.4 * GB,
      seeders: 260,
      publishedAt,
    });
  const hd1080 = (publishedAt?: Date) =>
    release('The.Long.Winter.2026.1080p.WEB-DL.DDP5.1.H264-KITE', {
      size: 6.1 * GB,
      seeders: 620,
      publishedAt,
    });
  const cam = release('The.Long.Winter.2026.1080p.HDCAM.x264-NOGRP', {
    seeders: 900,
  });

  it('selects nothing when nothing is accepted', () => {
    expect(chooseRelease(HD, [cam], MOVIE, undefined, NOW)).toEqual({});
    expect(chooseRelease(HD, [], MOVIE, undefined, NOW)).toEqual({});
  });

  it('selects a release of the first resolution at once', () => {
    const best = hd1080(hoursAgo(0));

    expect(
      chooseRelease(HD, [cam, hd720(hoursAgo(2)), best], MOVIE, undefined, NOW),
    ).toEqual({ release: best });
  });

  it('waits for the first resolution while a lesser release has been out for less than the wait time', () => {
    const lesser = hd720(hoursAgo(2));

    expect(chooseRelease(HD, [cam, lesser], MOVIE, undefined, NOW)).toEqual({
      waitUntil: new Date(NOW.getTime() + 4 * HOUR),
    });
  });

  it('selects a lesser release once the earliest accepted one has been out for the wait time', () => {
    const lesser = hd720(hoursAgo(6));

    expect(chooseRelease(HD, [cam, lesser], MOVIE, undefined, NOW)).toEqual({
      release: lesser,
    });
  });

  it('counts the wait from the earliest accepted release, and a release without a date as out long ago', () => {
    const early480 = release('The.Long.Winter.2026.480p.WEB.x264-mSD', {
      publishedAt: hoursAgo(10),
    });
    const withBoth = { ...HD, resolutions: [1080, 720, 480] };
    const lesser = hd720(hoursAgo(1));

    expect(
      chooseRelease(withBoth, [lesser, early480], MOVIE, undefined, NOW),
    ).toEqual({
      release: lesser,
    });
    // The 480p release is not accepted, so it does not start the wait
    expect(
      chooseRelease(HD, [lesser, early480], MOVIE, undefined, NOW),
    ).toEqual({
      waitUntil: new Date(NOW.getTime() + 5 * HOUR),
    });
    expect(chooseRelease(HD, [hd720()], MOVIE, undefined, NOW)).toEqual({
      release: hd720(),
    });
  });

  it('does not wait without a wait time or with another preference', () => {
    const lesser = hd720(hoursAgo(1));

    expect(
      chooseRelease({ ...HD, waitHours: 0 }, [lesser], MOVIE, undefined, NOW),
    ).toEqual({ release: lesser });
    expect(
      chooseRelease(
        { ...HD, prefer: QualityProfilePreference.Seeders },
        [lesser],
        MOVIE,
        undefined,
        NOW,
      ),
    ).toEqual({ release: lesser });
  });

  it('selects the smallest accepted release for a quality profile that prefers it', () => {
    const small = release('Show.S02E03.480p.WEB.x264-mSD', { size: 0.25 * GB });
    const larger = release('Show.S02E03.720p.WEB.h264-KITE', {
      size: 0.9 * GB,
    });
    const hevc = release('Show.S02E03.720p.WEB.H265-MINX', { size: 0.1 * GB });

    expect(
      chooseRelease(COMPACT, [larger, hevc, small], EPISODE, undefined, NOW),
    ).toEqual({ release: small });
  });
});
