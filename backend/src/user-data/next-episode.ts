import {
  EpisodeRefDto,
  MediaType,
  toEpisodeKey,
} from '../common/common.dto.js';
import { TmdbMovieFull, TmdbSeriesFull } from '../metadata/tmdb/tmdb.dto.js';

/** An episode of a series in watch order, or a movie as episode 0 of season 0, with when it aired or airs (null: not yet) */
export type WatchOrderEpisode = {
  season: number;
  episode: number;
  airDate: Date | null;
};

/** What a user would watch next of a title */
export type NextEpisode = WatchOrderEpisode;

/** The cached document of a title */
export type TitleDocument =
  | { mediaType: MediaType.Movie; movie: TmdbMovieFull }
  | { mediaType: MediaType.Series; series: TmdbSeriesFull };

type WatchedEpisode = {
  season: number;
  episode: number;
  watched: boolean;
};

/** What the user with the play states would watch next of the title */
export function nextOf(
  document: TitleDocument,
  playStates: WatchedEpisode[],
): NextEpisode | null {
  return document.mediaType === MediaType.Movie
    ? nextOfMovie(
        document.movie,
        playStates.find((state) => state.season === 0 && state.episode === 0),
      )
    : nextEpisodeOf(document.series, playStates);
}

/**
 * The episodes of a series in watch order: the seasons from 1 up in season
 * and episode order. Specials are outside it
 */
export function episodesInWatchOrder(
  series: TmdbSeriesFull,
): WatchOrderEpisode[] {
  return (series.seasons ?? [])
    .flatMap((season) =>
      (season.episodes ?? []).map((episode) => ({
        season: season.season_number ?? 0,
        episode: episode.episode_number ?? 0,
        airDate: episode.air_date ? new Date(episode.air_date) : null,
      })),
    )
    .filter((episode) => episode.season >= 1)
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
}

/** Whether an episode comes after another in watch order, where the seasons follow each other */
export const isAfter = (
  episode: EpisodeRefDto,
  other: EpisodeRefDto,
): boolean =>
  episode.season > other.season ||
  (episode.season === other.season && episode.episode > other.episode);

/**
 * The next episode: the first of the episodes, which are in watch order,
 * that the user has not watched, whatever they watched after it. An episode
 * that was skipped, or not played to its end, stays the next one until it is
 * watched. Nothing when every episode is watched
 */
export function findNextEpisode<T extends { season: number; episode: number }>(
  episodes: T[],
  playStates: WatchedEpisode[],
): T | undefined {
  const watchedEpisodeKeys = new Set(
    playStates.filter((state) => state.watched).map(toEpisodeKey),
  );

  return episodes.find(
    (episode) => !watchedEpisodeKeys.has(toEpisodeKey(episode)),
  );
}

/** The next episode of a series, null when every episode is watched */
export function nextEpisodeOf(
  series: TmdbSeriesFull,
  playStates: WatchedEpisode[],
): NextEpisode | null {
  return findNextEpisode(episodesInWatchOrder(series), playStates) ?? null;
}

/**
 * The movie itself, at season 0 and episode 0 as its play state is keyed,
 * while it is not watched. A movie without a release date counts as
 * released
 */
export function nextOfMovie(
  movie: TmdbMovieFull,
  playState: { watched: boolean } | undefined,
): NextEpisode | null {
  if (playState?.watched) return null;

  return {
    season: 0,
    episode: 0,
    airDate: movie.release_date ? new Date(movie.release_date) : new Date(0),
  };
}
