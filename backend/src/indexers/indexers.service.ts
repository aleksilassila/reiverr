import { EntityManager } from '@mikro-orm/sqlite';
import { MediaType, Target, Title } from '../common/common.dto.js';
import {
  TitleNames,
  titleNamesOfMovie,
  titleNamesOfSeries,
  yearOf,
} from '../common/title.utils.js';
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
import { IndexerDto, SearchSettingsDto } from './indexers.dto.js';
import {
  isReleaseOfMovie,
  isReleaseOfSeries,
  ReleaseNumbering,
  parseReleaseNumbering,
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
const SEARCH_SETTINGS_KEY = 'release-search';
const DEFAULT_SEARCH_SETTINGS: SearchSettingsDto = {
  strictManualSearches: false,
  strictAutomaticSearches: true,
};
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
  /**
   * Whether the name of the release is the title's (`isReleaseOfSeries`).
   * An indexer answers a search by words, so a search for a series also
   * finds the releases of series with a longer name; strict searches leave
   * those out. A release of a movie always is: its search keeps no other
   */
  isNamedAfterTitle: boolean;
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
  /** 0 for a season pack */
  episode: number;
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

/** Whether a release is a season pack of the season for episode 0, else a release of the episode */
const isOfSeason = (
  { kind, seasons, episodes }: ReleaseNumbering,
  season: number,
  episode: number,
): boolean =>
  episode === 0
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

  /**
   * Which searches of a series are strict, keeping only the releases named
   * after it: the manual ones, which a user selects a release from, and the
   * automatic ones, which a quality profile selects from
   */
  getSearchSettings(): Promise<SearchSettingsDto> {
    return this.settingsService.getOrCreateValue(
      SEARCH_SETTINGS_KEY,
      DEFAULT_SEARCH_SETTINGS,
    );
  }

  /** Takes effect with the next search: a quality profile that waits searches again at night, or when its feed has a release */
  updateSearchSettings(
    settings: SearchSettingsDto,
  ): Promise<SearchSettingsDto> {
    const { strictManualSearches, strictAutomaticSearches } = settings ?? {};
    if (
      typeof strictManualSearches !== 'boolean' ||
      typeof strictAutomaticSearches !== 'boolean'
    ) {
      throw new BadRequestException(
        'strictManualSearches and strictAutomaticSearches are booleans',
      );
    }

    return this.settingsService.saveValue(SEARCH_SETTINGS_KEY, {
      strictManualSearches,
      strictAutomaticSearches,
    });
  }

  /**
   * Releases of one episode, or the season packs of the season for episode
   * 0, with the most seeded first. Every release an indexer answers with
   * that has the numbers, each saying whether it is named after the series:
   * the caller leaves out the others when its search is strict.
   *
   * @param indexerIds the indexers to search, every one when null or left out
   */
  async searchSeriesReleases(
    tmdbId: string,
    season: number,
    episode: number,
    indexerIds?: string[] | null,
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
    const names = titleNamesOfSeries(series);
    const items = await this.searchAll(
      (indexer) => this.searchSeriesItems(indexer, query),
      indexerIds,
    );

    return this.remember(
      items.flatMap((item): Release[] => {
        const numbering = parseReleaseNumbering(item.title);
        const { seasons, episodes } = numbering;

        return isOfSeason(numbering, season, episode)
          ? [
              {
                ...item,
                seasons,
                episodes,
                isNamedAfterTitle: isReleaseOfSeries(item.title, names),
              },
            ]
          : [];
      }),
    );
  }

  /**
   * Releases of a movie, by its name and year, with the most seeded first
   *
   * @param indexerIds the indexers to search, every one when null or left out
   */
  async searchMovieReleases(
    tmdbId: string,
    indexerIds?: string[] | null,
  ): Promise<Release[]> {
    const metadata = await this.metadataService.getMovieByTmdbId(tmdbId);
    if (!metadata) throw new NotFoundException('Movie not found');

    const movie = metadata.tmdbMovie;
    const query: MovieQuery = {
      name: movie.title,
      tmdbId,
      imdbId: movie.imdb_id ?? movie.external_ids?.imdb_id ?? undefined,
      year: yearOf(movie.release_date),
    };
    const names = titleNamesOfMovie(movie);
    const items = await this.searchAll(
      (indexer) => this.searchMovieItems(indexer, query),
      indexerIds,
    );

    return this.remember(
      items
        .filter((item) => isReleaseOfMovie(item.title, names))
        .map((item): Release => ({
          ...item,
          seasons: [],
          episodes: [],
          isNamedAfterTitle: true,
        })),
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
      const numbering = parseReleaseNumbering(item.title);

      return targets
        .filter((target) => {
          const { mediaType, tmdbId, season, episode } = target;
          const namesOfTitle = names.get(`${mediaType}:${tmdbId}`);
          if (!namesOfTitle) return false;

          return mediaType === MediaType.Movie
            ? isReleaseOfMovie(item.title, namesOfTitle)
            : isOfSeason(numbering, season, episode) &&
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

      return movie && titleNamesOfMovie(movie);
    }

    const series = (
      await this.metadataService.findCachedSeries(this.em, tmdbId)
    )?.tmdbSeries;

    return series && titleNamesOfSeries(series);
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
   * Runs a search on every indexer, or on the ones given, and gives what
   * they found, with the ids the clients refer to the items by. Indexers
   * that fail are logged and left out; the search fails when all of the
   * searched ones do. Given only indexers that are no longer configured, it
   * finds nothing.
   */
  private async searchAll(
    search: (indexer: IndexerDto) => Promise<TorznabItem[]>,
    indexerIds?: string[] | null,
  ): Promise<FoundItem[]> {
    const configured = await this.getIndexers();
    if (!configured.length) {
      throw new BadRequestException('No indexers are configured');
    }
    const indexers = indexerIds
      ? configured.filter((indexer) => indexerIds.includes(indexer.id))
      : configured;
    if (!indexers.length) return [];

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
    const isSeasonPack = episode === 0;

    const mode = { t: tvSearch.length ? 'tvsearch' : 'search' };
    const supportsNumbers =
      tvSearch.includes('season') && (isSeasonPack || tvSearch.includes('ep'));
    const numbers = supportsNumbers
      ? { season, ...(!isSeasonPack && { ep: episode }) }
      : {};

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
      `S${pad(season)}` + (isSeasonPack ? '' : `E${pad(episode)}`);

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
