import { EntityManager } from '@mikro-orm/sqlite';
import { MediaType, Target, Title } from '../common/common.dto.js';
import { titleNamesOf, TitleNames, yearOf } from '../common/title.utils.js';
import { transactional } from '../common/transaction.utils.js';
import { JobsService } from '../jobs/jobs.service.js';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import axios from 'axios';
import { createHash, randomUUID } from 'node:crypto';
import { MetadataService } from '../metadata/metadata.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { IndexerDto } from './indexers.dto.js';
import {
  QUALITY_PROFILE_RESOLUTIONS,
  QualityProfileCodec,
  QualityProfileDto,
  QualityProfilePreference,
  SaveQualityProfileDto,
  VerdictDto,
} from './quality-profile.dto.js';
import {
  chooseRelease,
  JudgedTarget,
  judgeRelease,
} from './quality-profile.utils.js';
import {
  isReleaseOfMovie,
  isReleaseOfSeries,
  ParsedReleaseTitle,
  parseReleaseTitle,
} from './release-title.utils.js';
import {
  parseTorrentSource,
  ResolvedRelease,
} from '../common/torrent-source.utils.js';
import {
  parseTorznabCaps,
  parseTorznabItems,
  TorznabCaps,
  TorznabItem,
} from './torznab.utils.js';

const SETTINGS_KEY = 'indexers';
const QUALITY_PROFILES_KEY = 'quality-profiles';
const REQUEST_TIMEOUT = 30_000;
const RELEASE_TTL = 60 * 60 * 1000;
const MAX_REDIRECTS = 5;
// Movies and TV, of the Newznab categories
const FEED_CATEGORIES = '2000,5000';
const FEED_LIMIT = 100;

export interface Release extends TorznabItem {
  id: string;
  indexer: string;
  /** The indexers of the settings that list the release */
  indexerIds: string[];
  /** Empty for a movie */
  seasons: number[];
  /** Empty for a movie and for a season pack */
  episodes: number[];
}

/** An item of an indexer, as the clients refer to it */
type FoundItem = TorznabItem & Pick<Release, 'id' | 'indexer' | 'indexerIds'>;

/**
 * A release that appeared in the feed of an indexer, with the target it is
 * a release of (`findFeedMatches`)
 */
export interface FeedMatch {
  target: Target;
  /** The title of the release */
  title: string;
  indexer: string;
}

interface SeriesQuery {
  name: string;
  tmdbId: string;
  tvdbId?: string;
  imdbId?: string;
  season: number;
  episode?: number;
}

interface MovieQuery {
  name: string;
  tmdbId: string;
  imdbId?: string;
  year?: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Apostrophes and colons are not searched for; indexers write them differently */
const searchable = (name: string) => name.replace(/['’:]/g, '');

/** Whether a release is a season pack of the season, or with an episode a release of that episode */
const isOfSeason = (
  { kind, seasons, episodes }: ParsedReleaseTitle,
  season: number,
  episode?: number,
): boolean =>
  episode === undefined
    ? kind === 'season-pack' && seasons.includes(season)
    : kind === 'episode' &&
      seasons.includes(season) &&
      episodes.includes(episode);

@Injectable()
export class IndexersService {
  private readonly logger = new Logger(IndexersService.name);
  private readonly caps = new Map<string, Promise<TorznabCaps>>();
  // Download links carry the indexer API key, so releases stay on the server
  // and clients refer to them by id
  private readonly releases = new Map<
    string,
    { release: Release; expiresAt: number }
  >();
  // The guids of the last feed of each indexer, by its id: what is not
  // among them is new
  private readonly seenFeedGuids = new Map<string, Set<string>>();

  constructor(
    private readonly em: EntityManager,
    private readonly settingsService: SettingsService,
    private readonly metadataService: MetadataService,
    private readonly jobs: JobsService,
  ) {}

  /** The indexers of the settings. One saved before feeds were watched has its feed watched */
  async getIndexers(): Promise<IndexerDto[]> {
    const indexers = await this.settingsService.getOrCreateValue<IndexerDto[]>(
      SETTINGS_KEY,
      [],
    );

    return indexers.map((indexer) => ({
      ...indexer,
      watchFeed: indexer.watchFeed ?? true,
    }));
  }

  async updateIndexers(indexers: IndexerDto[]): Promise<IndexerDto[]> {
    const isValid =
      Array.isArray(indexers) &&
      indexers.every(
        (indexer) =>
          typeof indexer?.name === 'string' &&
          indexer.name.trim() &&
          typeof indexer.url === 'string' &&
          /^https?:\/\//.test(indexer.url.trim()) &&
          typeof indexer.apiKey === 'string' &&
          ['boolean', 'undefined'].includes(typeof indexer.watchFeed),
      );
    if (!isValid) {
      throw new BadRequestException(
        'Indexers need a name, an http(s) URL and an API key, and watchFeed is a boolean',
      );
    }

    const value: IndexerDto[] = indexers.map((indexer) => ({
      id: indexer.id || randomUUID(),
      name: indexer.name.trim(),
      url: indexer.url.trim(),
      apiKey: indexer.apiKey.trim(),
      watchFeed: indexer.watchFeed ?? true,
    }));

    this.caps.clear();
    this.seenFeedGuids.clear();
    for (const indexer of value) {
      await this.getCaps(indexer).catch((e) => {
        throw new BadRequestException(`${indexer.name}: ${e.message}`);
      });
    }

    return this.settingsService.saveValue(SETTINGS_KEY, value);
  }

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
   * Searches the indexers for the releases of a target and gives the one
   * the quality profile selects of them now, resolved, or until when it
   * waits for a better one, with how many releases were found and how many
   * of those it accepts. The rejected releases are left out, also one whose
   * info hash is only known once it is resolved. Fails when the quality
   * profile is gone, when the search fails, or when the link of the release
   * it selects does not lead to a torrent.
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
  }> {
    const qualityProfile = await this.getQualityProfile(qualityProfileId);
    const { mediaType, tmdbId, season, episode } = target;
    const releases =
      mediaType === MediaType.Movie
        ? await this.searchMovieReleases(tmdbId)
        : await this.searchSeriesReleases(tmdbId, season, episode || undefined);
    const judgedTarget = await this.toJudgedTarget(target);
    const now = new Date();
    let candidates = releases.filter(
      (release) => !rejectedInfoHashes.includes(release.infoHash),
    );

    for (;;) {
      const counts = {
        found: releases.length,
        accepted: candidates.filter(
          (release) =>
            judgeRelease(qualityProfile, release, judgedTarget).accepted,
        ).length,
      };
      const choice = chooseRelease(
        qualityProfile,
        candidates,
        judgedTarget,
        now,
      );
      if (!choice.release) return { waitUntil: choice.waitUntil, ...counts };

      const release = await this.resolveRelease(choice.release);
      if (!rejectedInfoHashes.includes(release.infoHash)) {
        return { release, ...counts };
      }
      candidates = candidates.filter((release) => release !== choice.release);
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
    const judgedTarget = await this.toJudgedTarget(target);
    const now = new Date();
    const verdicts = new Map<string, VerdictDto[]>(
      releases.map((release) => [release.id, []]),
    );

    for (const qualityProfile of qualityProfiles) {
      const selected = chooseRelease(
        qualityProfile,
        releases,
        judgedTarget,
        now,
      ).release;
      for (const release of releases) {
        verdicts.get(release.id).push({
          qualityProfileId: qualityProfile.id,
          ...judgeRelease(qualityProfile, release, judgedTarget),
          selected: release === selected,
        });
      }
    }

    return verdicts;
  }

  /** How the releases of a target are measured: a season pack by the episodes of its season */
  private async toJudgedTarget(target: Target): Promise<JudgedTarget> {
    const { mediaType, tmdbId, season, episode } = target;
    if (mediaType === MediaType.Movie || episode !== 0) {
      return { mediaType, episode };
    }

    const metadata = await this.metadataService.getSeriesByTmdbId(tmdbId);
    if (!metadata) throw new NotFoundException('Series not found');

    return {
      mediaType,
      episode,
      episodesInSeason:
        metadata.tmdbSeries.seasons?.find((s) => s.season_number === season)
          ?.episodes?.length ?? 0,
    };
  }

  /**
   * Releases of one episode, or the season packs of the season when no
   * episode is given, with the most seeded first.
   */
  async searchSeriesReleases(
    tmdbId: string,
    season: number,
    episode?: number,
  ): Promise<Release[]> {
    const metadata = await this.metadataService.getSeriesByTmdbId(tmdbId);
    if (!metadata) throw new NotFoundException('Series not found');

    const series = metadata.tmdbSeries;
    const query: SeriesQuery = {
      name: series.name,
      tmdbId,
      tvdbId: series.external_ids?.tvdb_id
        ? String(series.external_ids.tvdb_id)
        : undefined,
      imdbId: series.external_ids?.imdb_id ?? undefined,
      season,
      episode,
    };
    const items = await this.searchAll((indexer) =>
      this.searchSeriesItems(indexer, query),
    );

    return this.remember(
      items.flatMap((item): Release[] => {
        const parsed = parseReleaseTitle(item.title);
        const { seasons, episodes } = parsed;

        return isOfSeason(parsed, season, episode)
          ? [{ ...item, seasons, episodes }]
          : [];
      }),
    );
  }

  /** Releases of a movie, by its name and year, with the most seeded first */
  async searchMovieReleases(tmdbId: string): Promise<Release[]> {
    const metadata = await this.metadataService.getMovieByTmdbId(tmdbId);
    if (!metadata) throw new NotFoundException('Movie not found');

    const movie = metadata.tmdbMovie;
    const query: MovieQuery = {
      name: movie.title,
      tmdbId,
      imdbId: movie.imdb_id ?? movie.external_ids?.imdb_id ?? undefined,
      year: yearOf(movie.release_date),
    };
    const names = titleNamesOf(
      [movie.title, movie.original_title],
      movie.release_date,
    );
    const items = await this.searchAll((indexer) =>
      this.searchMovieItems(indexer, query),
    );

    return this.remember(
      items
        .filter((item) => isReleaseOfMovie(item.title, names))
        .map((item): Release => ({ ...item, seasons: [], episodes: [] })),
    );
  }

  /**
   * The releases that appeared in the feeds of the watched indexers since
   * they were last looked at, each with the target, of the ones given, that
   * it is a release of by its title: a season pack for a season (episode
   * 0), a release of the episode, or of the movie. A feed is the newest
   * items of an indexer, and what was not in it at the last call is new, so
   * the first call after a start gives every match of the feeds. Without
   * targets nothing is fetched. An indexer that fails is logged and left
   * out, and a title whose document is not cached is matched by nothing.
   */
  async findFeedMatches(targets: Target[]): Promise<FeedMatch[]> {
    if (!targets.length) return [];

    const items = await this.fetchNewFeedItems();
    if (!items.length) return [];

    const names = new Map<string, TitleNames | undefined>();
    for (const { mediaType, tmdbId } of targets) {
      const key = `${mediaType}:${tmdbId}`;
      if (!names.has(key)) {
        names.set(key, await this.findTitleNames({ mediaType, tmdbId }));
      }
    }

    return items.flatMap((item) => {
      const parsed = parseReleaseTitle(item.title);

      return targets
        .filter((target) => {
          const { mediaType, tmdbId, season, episode } = target;
          const namesOfTitle = names.get(`${mediaType}:${tmdbId}`);
          if (!namesOfTitle) return false;

          return mediaType === MediaType.Movie
            ? isReleaseOfMovie(item.title, namesOfTitle)
            : isOfSeason(parsed, season, episode || undefined) &&
                isReleaseOfSeries(item.title, namesOfTitle);
        })
        .map((target) => ({
          target,
          title: item.title,
          indexer: item.indexer,
        }));
    });
  }

  /** The names the releases of a title carry, from its cached document: nothing is fetched */
  private async findTitleNames({
    mediaType,
    tmdbId,
  }: Title): Promise<TitleNames | undefined> {
    if (mediaType === MediaType.Movie) {
      const movie = (
        await this.metadataService.findCachedMovie(this.em, tmdbId)
      )?.tmdbMovie;

      return (
        movie &&
        titleNamesOf([movie.title, movie.original_title], movie.release_date)
      );
    }

    const series = (
      await this.metadataService.findCachedSeries(this.em, tmdbId)
    )?.tmdbSeries;

    return (
      series &&
      titleNamesOf([series.name, series.original_name], series.first_air_date)
    );
  }

  /**
   * The newest items of the feed of every indexer whose feed is watched,
   * without the ones its feed had at the last call
   */
  private async fetchNewFeedItems(): Promise<
    (TorznabItem & Pick<Release, 'indexer'>)[]
  > {
    const indexers = (await this.getIndexers()).filter(
      (indexer) => indexer.watchFeed,
    );
    const feeds = await Promise.allSettled(
      indexers.map(async (indexer) =>
        parseTorznabItems(
          await this.request(indexer, {
            t: 'search',
            cat: FEED_CATEGORIES,
            limit: FEED_LIMIT,
          }),
        ),
      ),
    );

    return feeds.flatMap((feed, i) => {
      const indexer = indexers[i];
      if (feed.status === 'rejected') {
        this.logger.warn(
          `Could not read the feed of ${indexer.name}: ${feed.reason?.message}`,
        );
        return [];
      }

      const seen = this.seenFeedGuids.get(indexer.id) ?? new Set<string>();
      this.seenFeedGuids.set(
        indexer.id,
        new Set(feed.value.map((item) => item.guid)),
      );

      return feed.value
        .filter((item) => !seen.has(item.guid))
        .map((item) => ({ ...item, indexer: item.tracker ?? indexer.name }));
    });
  }

  getRelease(id: string): Release | undefined {
    const entry = this.releases.get(id);

    return entry && entry.expiresAt > Date.now() ? entry.release : undefined;
  }

  /**
   * A release with what it is downloaded from: its magnet link, or the
   * .torrent file behind its download link, and the info hash they give.
   * Fails when the link does not lead to a torrent.
   */
  async resolveRelease(release: Release): Promise<ResolvedRelease> {
    const { title, indexer, size, magnetUrl, downloadUrl, infoHash } = release;
    if (!magnetUrl && !downloadUrl && !infoHash) {
      throw new BadGatewayException(
        `"${title}" has no magnet link, download link or hash`,
      );
    }

    try {
      const torrent = parseTorrentSource(
        magnetUrl ||
          (downloadUrl
            ? await this.fetchTorrent(downloadUrl)
            : `magnet:?xt=urn:btih:${infoHash}`),
      );

      return {
        infoHash: torrent.infoHash,
        title,
        indexer,
        size,
        magnetUrl: torrent.magnetUrl,
        torrentFile: torrent.torrentFile,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);

      throw new BadGatewayException(
        `Could not get the torrent of "${title}": ${reason}`,
      );
    }
  }

  /**
   * Runs a search on every indexer and gives what they found, with the ids
   * the clients refer to the items by. Indexers that fail are logged and
   * left out; the search fails when all of them do.
   */
  private async searchAll(
    search: (indexer: IndexerDto) => Promise<TorznabItem[]>,
  ): Promise<FoundItem[]> {
    const indexers = await this.getIndexers();
    if (!indexers.length) {
      throw new BadRequestException('No indexers are configured');
    }

    const results = await Promise.allSettled(
      indexers.map(async (indexer) =>
        (await search(indexer)).map((item): FoundItem => ({
          ...item,
          id: createHash('sha1')
            .update(`${indexer.id}:${item.guid}`)
            .digest('hex'),
          indexer: item.tracker ?? indexer.name,
          indexerIds: [indexer.id],
        })),
      ),
    );

    const failures = results.flatMap((result, i) =>
      result.status === 'rejected'
        ? [`${indexers[i].name}: ${result.reason?.message}`]
        : [],
    );
    failures.forEach((failure) =>
      this.logger.warn(`Search failed, ${failure}`),
    );
    if (failures.length === indexers.length) {
      throw new BadGatewayException(failures.join('; '));
    }

    return results.flatMap((result) =>
      result.status === 'fulfilled' ? result.value : [],
    );
  }

  /**
   * Searches by an id the indexer supports and falls back to the series name
   * when it supports none or the id search finds nothing.
   */
  private async searchSeriesItems(
    indexer: IndexerDto,
    query: SeriesQuery,
  ): Promise<TorznabItem[]> {
    const { tvSearch } = await this.getCaps(indexer);
    const { season, episode } = query;

    const mode = { t: tvSearch.length ? 'tvsearch' : 'search' };
    const supportsNumbers =
      tvSearch.includes('season') &&
      (episode === undefined || tvSearch.includes('ep'));
    const numbers = supportsNumbers ? { season, ep: episode } : {};

    const id = tvSearch.includes('tmdbid')
      ? { tmdbid: query.tmdbId }
      : tvSearch.includes('tvdbid') && query.tvdbId
        ? { tvdbid: query.tvdbId }
        : tvSearch.includes('imdbid') && query.imdbId
          ? { imdbid: query.imdbId }
          : undefined;

    if (id && supportsNumbers) {
      const items = parseTorznabItems(
        await this.request(indexer, { ...mode, ...id, ...numbers }),
      );
      if (items.length) return items;
    }

    const name = searchable(query.name);
    const numbering =
      `S${pad(season)}` + (episode === undefined ? '' : `E${pad(episode)}`);

    return parseTorznabItems(
      await this.request(indexer, {
        ...mode,
        q: supportsNumbers ? name : `${name} ${numbering}`,
        ...numbers,
      }),
    );
  }

  /**
   * Searches by an id the indexer supports and falls back to the movie name
   * with its year when it supports none or the id search finds nothing.
   */
  private async searchMovieItems(
    indexer: IndexerDto,
    query: MovieQuery,
  ): Promise<TorznabItem[]> {
    const { movieSearch } = await this.getCaps(indexer);

    const mode = { t: movieSearch.length ? 'movie' : 'search' };
    const id = movieSearch.includes('tmdbid')
      ? { tmdbid: query.tmdbId }
      : movieSearch.includes('imdbid') && query.imdbId
        ? { imdbid: query.imdbId }
        : undefined;

    if (id) {
      const items = parseTorznabItems(
        await this.request(indexer, { ...mode, ...id }),
      );
      if (items.length) return items;
    }

    const name = searchable(query.name);
    const { year } = query;
    const byYear = year !== undefined && movieSearch.includes('year');

    return parseTorznabItems(
      await this.request(indexer, {
        ...mode,
        q: year === undefined || byYear ? name : `${name} ${year}`,
        ...(byYear && { year }),
      }),
    );
  }

  private getCaps(indexer: IndexerDto): Promise<TorznabCaps> {
    const key = `${indexer.url}|${indexer.apiKey}`;

    if (!this.caps.has(key)) {
      const caps = this.request(indexer, { t: 'caps' }).then(parseTorznabCaps);
      caps.catch(() => this.caps.delete(key));
      this.caps.set(key, caps);
    }

    return this.caps.get(key);
  }

  private async request(
    indexer: IndexerDto,
    params: Record<string, string | number | undefined>,
  ): Promise<string> {
    const base = indexer.url.replace(/\/+$/, '');

    const response = await axios.get<string>(
      base.endsWith('/api') ? base : `${base}/api`,
      {
        params: { apikey: indexer.apiKey, ...params },
        responseType: 'text',
        timeout: REQUEST_TIMEOUT,
      },
    );

    return response.data;
  }

  private async fetchTorrent(
    url: string,
    redirects = MAX_REDIRECTS,
  ): Promise<string | Buffer> {
    const response = await axios.get<ArrayBuffer>(url, {
      responseType: 'arraybuffer',
      maxRedirects: 0,
      timeout: REQUEST_TIMEOUT,
      validateStatus: (status) => status < 400,
    });

    // Jackett redirects its download links to a magnet link for some trackers
    const location: string | undefined = response.headers.location;
    if (response.status >= 300 && location) {
      if (location.startsWith('magnet:')) return location;
      if (!redirects) throw new Error('Too many redirects');

      return this.fetchTorrent(
        new URL(location, url).toString(),
        redirects - 1,
      );
    }

    return Buffer.from(response.data);
  }

  /**
   * Keeps the releases of a search for the clients to refer to by id, the
   * most seeded first and each torrent once: the same torrent can be listed
   * by several indexers, and is then of all of them
   */
  private remember(releases: Release[]): Release[] {
    const sorted = [...releases].sort((a, b) => b.seeders - a.seeders);
    const unique = sorted.flatMap((release, i): Release[] => {
      if (!release.infoHash) return [release];

      const listings = sorted.filter((r) => r.infoHash === release.infoHash);
      if (sorted.indexOf(listings[0]) !== i) return [];

      return [
        {
          ...release,
          indexerIds: [...new Set(listings.flatMap((r) => r.indexerIds))],
        },
      ];
    });

    const now = Date.now();
    for (const [id, entry] of this.releases) {
      if (entry.expiresAt <= now) this.releases.delete(id);
    }
    for (const release of unique) {
      this.releases.set(release.id, { release, expiresAt: now + RELEASE_TTL });
    }

    return unique;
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
