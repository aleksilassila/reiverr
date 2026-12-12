import { BadGatewayException } from '@nestjs/common';
import { MediaType, Target } from '../common/common.dto.js';
import type { Release } from './indexers.service.js';
import {
  QualityProfileCodec,
  QualityProfileDto,
  QualityProfilePreference,
} from './quality-profile.dto.js';
import { QualityProfilesService } from './quality-profiles.service.js';

const GB = 1024 ** 3;
const HOUR = 60 * 60 * 1000;
const EPISODE: Target = {
  mediaType: MediaType.Series,
  tmdbId: '100',
  season: 2,
  episode: 3,
};
const HD: QualityProfileDto = {
  id: 'hd',
  name: 'HD',
  resolutions: [1080, 720],
  prefer: QualityProfilePreference.Resolution,
  codec: QualityProfileCodec.Any,
  acceptsHdr: false,
  maxEpisodeBytes: null,
  maxMovieBytes: null,
  minSeeders: 0,
  indexerIds: null,
  rejectedWords: [],
  waitHours: 0,
};

const release = (title: string, fields: Partial<Release> = {}): Release => ({
  id: title,
  guid: title,
  title,
  peers: 0,
  seasons: [2],
  episodes: [3],
  isNamedAfterTitle: true,
  size: 1 * GB,
  seeders: 10,
  indexer: 'Fake',
  indexerIds: ['fake'],
  downloadUrl: `http://indexer/dl/${title}`,
  ...fields,
});
const FULL_HD = release('Show.S02E03.1080p.WEB-GRP');
const OTHER_FULL_HD = release('Show.S02E03.1080p.WEB-OTHER', { seeders: 5 });
const HD_READY = release('Show.S02E03.720p.WEB-GRP');
const infoHashOf = (title: string) => `hash of ${title}`;

/** The service over indexers that answer a search with the releases, where the links of the unresolved titles lead to no torrent */
function createService(
  releases: Release[],
  unresolved: string[] = [],
  qualityProfile = HD,
) {
  const indexers = {
    searchSeriesReleases: vi.fn(async () => releases),
    getSearchSettings: async () => ({ strictAutomaticSearches: true }),
    resolveRelease: vi.fn(async ({ title, indexer, size }: Release) => {
      if (unresolved.includes(title)) {
        throw new BadGatewayException(
          `Could not get the torrent of "${title}": not a torrent`,
        );
      }

      return { infoHash: infoHashOf(title), title, indexer, size };
    }),
  };
  const settings = { getOrCreateValue: async () => [qualityProfile] };
  const metadata = { getEpisodeCounts: async () => new Map([[2, 10]]) };
  const service = new QualityProfilesService(
    undefined,
    settings as never,
    metadata as never,
    indexers as never,
    undefined,
  );

  return { service, indexers };
}

describe('QualityProfilesService.findRelease', () => {
  it('selects the best release and resolves it', async () => {
    const { service, indexers } = createService([
      HD_READY,
      OTHER_FULL_HD,
      FULL_HD,
    ]);

    expect(await service.findRelease('hd', EPISODE, [])).toEqual({
      release: expect.objectContaining({ title: FULL_HD.title }),
      found: 3,
      accepted: 3,
      unresolved: 0,
    });
    // Every indexer is searched
    expect(indexers.searchSeriesReleases).toHaveBeenCalledWith(
      '100',
      2,
      3,
      null,
    );
  });

  it('searches only the indexers of the quality profile', async () => {
    const { service, indexers } = createService([FULL_HD], [], {
      ...HD,
      indexerIds: ['fake'],
    });

    await service.findRelease('hd', EPISODE, []);
    expect(indexers.searchSeriesReleases).toHaveBeenCalledWith('100', 2, 3, [
      'fake',
    ]);
  });

  it('selects the next release when the link of the best one leads to no torrent', async () => {
    const { service, indexers } = createService(
      [HD_READY, OTHER_FULL_HD, FULL_HD],
      [FULL_HD.title],
    );

    expect(await service.findRelease('hd', EPISODE, [])).toEqual({
      release: expect.objectContaining({ title: OTHER_FULL_HD.title }),
      found: 3,
      accepted: 3,
      unresolved: 1,
    });
    expect(indexers.resolveRelease).toHaveBeenCalledTimes(2);
  });

  it('selects nothing when no link leads to a torrent, and does not fail', async () => {
    const { service } = createService(
      [HD_READY, FULL_HD],
      [HD_READY.title, FULL_HD.title],
    );

    expect(await service.findRelease('hd', EPISODE, [])).toEqual({
      waitUntil: undefined,
      found: 2,
      accepted: 2,
      unresolved: 2,
    });
  });

  it('waits for a better release when only the link of a lesser one is left', async () => {
    const publishedAt = new Date();
    const { service } = createService(
      [{ ...HD_READY, publishedAt }, FULL_HD],
      [FULL_HD.title],
      { ...HD, waitHours: 6 },
    );

    expect(await service.findRelease('hd', EPISODE, [])).toEqual({
      waitUntil: new Date(publishedAt.getTime() + 6 * HOUR),
      found: 2,
      accepted: 2,
      unresolved: 1,
    });
  });

  it('leaves out a release that is rejected, also by the info hash it resolves to', async () => {
    const { service } = createService([HD_READY, OTHER_FULL_HD, FULL_HD]);

    expect(
      await service.findRelease('hd', EPISODE, [infoHashOf(FULL_HD.title)]),
    ).toEqual({
      release: expect.objectContaining({ title: OTHER_FULL_HD.title }),
      found: 3,
      accepted: 3,
      unresolved: 0,
    });
  });

  it('fails when the search fails', async () => {
    const { service, indexers } = createService([]);
    indexers.searchSeriesReleases.mockRejectedValue(
      new BadGatewayException('Fake: timeout'),
    );

    await expect(service.findRelease('hd', EPISODE, [])).rejects.toThrow(
      'Fake: timeout',
    );
  });
});
