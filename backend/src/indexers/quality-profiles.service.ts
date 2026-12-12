import { EntityManager } from '@mikro-orm/sqlite';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MediaType, Target } from '../common/common.dto.js';
import { ResolvedRelease } from '../common/torrent-source.utils.js';
import { transactional } from '../common/transaction.utils.js';
import { JobsService } from '../jobs/jobs.service.js';
import { MetadataService } from '../metadata/metadata.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { IndexersService, Release } from './indexers.service.js';
import {
  QUALITY_PROFILE_RESOLUTIONS,
  QualityProfileCodec,
  QualityProfileDto,
  QualityProfilePreference,
  SaveQualityProfileDto,
  VerdictDto,
} from './quality-profile.dto.js';
import { chooseRelease, judgeRelease } from './quality-profile.utils.js';

const QUALITY_PROFILES_KEY = 'quality-profiles';

@Injectable()
export class QualityProfilesService {
  private readonly logger = new Logger(QualityProfilesService.name);

  constructor(
    private readonly em: EntityManager,
    private readonly settingsService: SettingsService,
    private readonly metadataService: MetadataService,
    private readonly indexersService: IndexersService,
    private readonly jobs: JobsService,
  ) {}

  getQualityProfiles(): Promise<QualityProfileDto[]> {
    return this.settingsService.getOrCreateValue<QualityProfileDto[]>(
      QUALITY_PROFILES_KEY,
      [],
    );
  }

  /** A quality profile by its id, a 404 when there is none */
  async getQualityProfile(id: string): Promise<QualityProfileDto> {
    const qualityProfiles = await this.getQualityProfiles();
    const qualityProfile = qualityProfiles.find(
      (existing) => existing.id === id,
    );
    if (!qualityProfile) {
      throw new NotFoundException('Quality profile not found');
    }

    return qualityProfile;
  }

  /** Adds a quality profile, under an id of the server's */
  async createQualityProfile(
    qualityProfile: SaveQualityProfileDto,
  ): Promise<QualityProfileDto> {
    const value = toQualityProfile(randomUUID(), qualityProfile);
    const qualityProfiles = await this.getQualityProfiles();
    await this.settingsService.saveValue(QUALITY_PROFILES_KEY, [
      ...qualityProfiles,
      value,
    ]);

    return value;
  }

  /**
   * Replaces a quality profile with what is given. What it selected stays
   * as it is; what still waits for it to select a release is looked at
   * again, which requests is told by a job.
   */
  async updateQualityProfile(
    id: string,
    qualityProfile: SaveQualityProfileDto,
  ): Promise<QualityProfileDto> {
    const qualityProfiles = await this.getQualityProfiles();
    if (!qualityProfiles.some((existing) => existing.id === id)) {
      throw new NotFoundException('Quality profile not found');
    }
    const value = toQualityProfile(id, qualityProfile);

    await transactional(this.em, async (tx) => {
      await this.settingsService.saveValueIn(
        tx,
        QUALITY_PROFILES_KEY,
        qualityProfiles.map((existing) =>
          existing.id === id ? value : existing,
        ),
      );
      await this.jobs.enqueue(tx, 'requests.selectWaitingReleases', {
        qualityProfileId: id,
      });
    });

    return value;
  }

  /**
   * Deletes a quality profile. What refers to it goes with it, which
   * requests is told by a job.
   */
  async deleteQualityProfile(id: string): Promise<void> {
    const qualityProfiles = await this.getQualityProfiles();
    if (!qualityProfiles.some((existing) => existing.id === id)) {
      throw new NotFoundException('Quality profile not found');
    }

    await transactional(this.em, async (tx) => {
      await this.settingsService.saveValueIn(
        tx,
        QUALITY_PROFILES_KEY,
        qualityProfiles.filter((existing) => existing.id !== id),
      );
      await this.jobs.enqueue(tx, 'requests.forgetQualityProfile', {
        qualityProfileId: id,
      });
    });
  }

  /**
   * Searches the indexers of the quality profile for the releases of a
   * target and gives the one it selects of them now, resolved, or until
   * when it waits for a better one, with how many releases were found and
   * how many of those it accepts. An indexer that fails is left out, and
   * the search fails when all of the quality profile's do, so that it is
   * tried again. The rejected releases are left out, also one whose
   * info hash is only known once it is resolved. A release whose link does
   * not lead to a torrent is left out of this search as well, and the next
   * one is chosen: `unresolved` counts those. Fails when the quality profile
   * is gone or when the search fails.
   */
  async findRelease(
    qualityProfileId: string,
    target: Target,
    rejectedInfoHashes: string[],
  ): Promise<{
    release?: ResolvedRelease;
    waitUntil?: Date;
    found: number;
    accepted: number;
    unresolved: number;
  }> {
    const qualityProfile = await this.getQualityProfile(qualityProfileId);
    const { mediaType, tmdbId, season, episode } = target;
    const releases = await this.filterReleases(
      mediaType === MediaType.Movie
        ? await this.indexersService.searchMovieReleases(
            tmdbId,
            qualityProfile.indexerIds,
          )
        : await this.indexersService.searchSeriesReleases(
            tmdbId,
            season,
            episode,
            qualityProfile.indexerIds,
          ),
    );
    const episodesInSeason = await this.countEpisodesInSeason(target);
    const now = new Date();
    let candidates = releases.filter(
      (release) => !rejectedInfoHashes.includes(release.infoHash),
    );
    const found = releases.length;
    const accepted = candidates.filter(
      (candidate) =>
        judgeRelease(qualityProfile, candidate, target, episodesInSeason)
          .accepted,
    ).length;

    let unresolved = 0;

    for (;;) {
      const choice = chooseRelease(
        qualityProfile,
        candidates,
        target,
        episodesInSeason,
        now,
      );
      if (!choice.release) {
        return { waitUntil: choice.waitUntil, found, accepted, unresolved };
      }

      const resolved = await this.indexersService
        .resolveRelease(choice.release)
        .catch((error: Error) => {
          this.logger.warn(`${error.message}. Choosing the next release`);
          return undefined;
        });
      if (resolved && !rejectedInfoHashes.includes(resolved.infoHash)) {
        return { release: resolved, found, accepted, unresolved };
      }
      if (!resolved) unresolved++;
      candidates = candidates.filter(
        (candidate) => candidate !== choice.release,
      );
    }
  }

  /**
   * What every quality profile says of the releases of a search for a
   * target, by the id of the release: its verdict, and whether the release
   * is the one the quality profile would select of them now
   */
  async judgeReleases(
    target: Target,
    releases: Release[],
  ): Promise<Map<string, VerdictDto[]>> {
    const qualityProfiles = await this.getQualityProfiles();
    const episodesInSeason = await this.countEpisodesInSeason(target);
    const filteredReleases = await this.filterReleases(releases);
    const now = new Date();
    const verdicts = new Map<string, VerdictDto[]>(
      releases.map((release) => [release.id, []]),
    );

    for (const qualityProfile of qualityProfiles) {
      const selected = chooseRelease(
        qualityProfile,
        filteredReleases,
        target,
        episodesInSeason,
        now,
      ).release;
      for (const release of releases) {
        verdicts.get(release.id).push({
          qualityProfileId: qualityProfile.id,
          ...(filteredReleases.includes(release)
            ? judgeRelease(qualityProfile, release, target, episodesInSeason)
            : { accepted: false, reason: 'Not named after the series' }),
          selected: release === selected,
        });
      }
    }

    return verdicts;
  }

  /** Filters the releases of a search for the quality profiles: with strict automatic searches, the ones named after the title are left */
  private async filterReleases(releases: Release[]): Promise<Release[]> {
    const { strictAutomaticSearches } =
      await this.indexersService.getSearchSettings();

    return strictAutomaticSearches
      ? releases.filter((release) => release.isNamedAfterTitle)
      : releases;
  }

  /** The episodes of the season of a target, as the cached document of its series lists them; none for a movie */
  private async countEpisodesInSeason({
    mediaType,
    tmdbId,
    season,
  }: Target): Promise<number | undefined> {
    if (mediaType === MediaType.Movie) return undefined;

    const episodeCounts = await this.metadataService.getEpisodeCounts(
      this.em,
      tmdbId,
    );

    return episodeCounts.get(season);
  }
}

const isOneOf = <T>(values: T[], value: unknown): value is T =>
  values.includes(value as T);

const isByteLimit = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && value > 0);

/** The quality profile of a request body as it is stored, or a 400 that says what is wrong with it */
function toQualityProfile(
  id: string,
  qualityProfile: SaveQualityProfileDto,
): QualityProfileDto {
  const invalid = (message: string) => new BadRequestException(message);
  const {
    name,
    resolutions,
    prefer,
    codec,
    acceptsHdr,
    maxEpisodeBytes,
    maxMovieBytes,
    minSeeders,
    indexerIds,
    rejectedWords,
    waitHours,
  } = qualityProfile ?? ({} as SaveQualityProfileDto);

  if (typeof name !== 'string' || !name.trim()) {
    throw invalid('A quality profile needs a name');
  }
  if (
    !Array.isArray(resolutions) ||
    !resolutions.length ||
    !resolutions.every((r) => isOneOf(QUALITY_PROFILE_RESOLUTIONS, r))
  ) {
    throw invalid(
      `resolutions must have at least one of ${QUALITY_PROFILE_RESOLUTIONS.join(', ')}`,
    );
  }
  if (!isOneOf(Object.values(QualityProfilePreference), prefer)) {
    throw invalid('prefer must be resolution, smallest or seeders');
  }
  if (!isOneOf(Object.values(QualityProfileCodec), codec)) {
    throw invalid('codec must be any or h264');
  }
  if (typeof acceptsHdr !== 'boolean') {
    throw invalid('acceptsHdr must be a boolean');
  }
  if (!isByteLimit(maxEpisodeBytes) || !isByteLimit(maxMovieBytes)) {
    throw invalid(
      'maxEpisodeBytes and maxMovieBytes must be null or greater than 0',
    );
  }
  if (!Number.isInteger(minSeeders) || minSeeders < 0) {
    throw invalid('minSeeders must be a whole number, 0 or greater');
  }
  if (
    indexerIds !== null &&
    !(
      Array.isArray(indexerIds) &&
      indexerIds.length &&
      indexerIds.every((indexerId) => typeof indexerId === 'string')
    )
  ) {
    throw invalid('indexerIds must be null or the ids of indexers');
  }
  if (
    !Array.isArray(rejectedWords) ||
    !rejectedWords.every(
      (word) =>
        typeof word === 'string' && /^[\p{L}\p{N}]+$/u.test(word.trim()),
    )
  ) {
    throw invalid('rejectedWords must be words of letters and digits');
  }
  if (typeof waitHours !== 'number' || !(waitHours >= 0)) {
    throw invalid('waitHours must be a number, 0 or greater');
  }

  return {
    id,
    name: name.trim(),
    resolutions: QUALITY_PROFILE_RESOLUTIONS.filter((r) =>
      resolutions.includes(r),
    ),
    prefer,
    codec,
    acceptsHdr,
    maxEpisodeBytes,
    maxMovieBytes,
    minSeeders,
    indexerIds: indexerIds && [...new Set(indexerIds)],
    rejectedWords: [
      ...new Set(rejectedWords.map((word) => word.trim().toLowerCase())),
    ],
    waitHours,
  };
}
