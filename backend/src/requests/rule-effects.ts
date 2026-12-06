import { EpisodeRefDto, toEpisodeKey } from '../common/common.dto.js';
import { findNextEpisode } from '../user-data/next-episode.js';
import type { PlayState } from '../user-data/play-state.entity.js';
import type { RequestRule } from './request-rule.entity.js';
import type { RequestSource } from './request-source.entity.js';
import { hasSource } from './requests.utils.js';

const HOUR = 60 * 60 * 1000;

/** What the rule of a user does with the request of an episode or a movie, unless the request is pinned */
export enum RuleEffect {
  /** Download ahead makes the request, also after it is deleted */
  Requested = 'requested',
  /** The keep settings delete the request, also as it is made */
  Deleted = 'deleted',
}

export type EpisodeRuleEffect = EpisodeRefDto & { effect: RuleEffect };

/**
 * What the rule of a user does with the requests of a title, for the
 * episodes it does something with. Both limits go by the next episode and
 * count episodes from it, whatever is requested or watched around it; with
 * every episode watched, the next episode is taken to come after the last.
 *
 * Download ahead requests the next episode and the ones after it, `keepNext`
 * episodes in all, of which the unwatched ones with a source get a request:
 * a source is how the user says what to get as they go, and a quality
 * profile is one before it has selected a release, so that the request is
 * there to wait for it. Nothing ahead of them is deleted.
 *
 * The keep settings delete the requests before the `keepWatched` episodes
 * that precede the next one, so of watched episodes only, and leave the ones
 * watched within `keepWatchedHours`.
 *
 * @param episodes of the title in watch order; a movie is the one episode 0 of season 0
 */
export function getRuleEffects(options: {
  rule: Pick<RequestRule, 'keepNext' | 'keepWatched' | 'keepWatchedHours'>;
  episodeRefs: EpisodeRefDto[];
  playStates: Pick<PlayState, 'season' | 'episode' | 'watched' | 'watchedAt'>[];
  sources: RequestSource[];
  now: Date;
}): EpisodeRuleEffect[] {
  const { rule, episodeRefs, playStates, sources, now } = options;
  const { keepNext, keepWatched, keepWatchedHours } = rule;
  const playStatesByEpisodeKey = new Map(
    playStates.map((state) => [toEpisodeKey(state), state]),
  );
  const sourcesByEpisodeKey = new Map(
    sources.map((source) => [toEpisodeKey(source), source]),
  );
  const watchedAtOf = (episodeRef: EpisodeRefDto) => {
    const playState = playStatesByEpisodeKey.get(toEpisodeKey(episodeRef));
    if (!playState?.watched) return undefined;

    // Marked watched before the time was stored: watched long ago
    return playState.watchedAt?.getTime() ?? 0;
  };

  const nextEpisode = findNextEpisode(episodeRefs, playStates);
  const next = nextEpisode
    ? episodeRefs.indexOf(nextEpisode)
    : episodeRefs.length;
  const effects: EpisodeRuleEffect[] = [];

  if (keepWatched !== null || keepWatchedHours !== null) {
    const keptFrom = Math.max(0, next - (keepWatched ?? 0));
    for (const { season, episode } of episodeRefs.slice(0, keptFrom)) {
      const isRecent =
        keepWatchedHours !== null &&
        now.getTime() - (watchedAtOf({ season, episode }) ?? 0) <
          keepWatchedHours * HOUR;
      if (!isRecent) {
        effects.push({ season, episode, effect: RuleEffect.Deleted });
      }
    }
  }

  if (keepNext !== null) {
    for (const { season, episode } of episodeRefs.slice(
      next,
      next + keepNext,
    )) {
      const episodeKey = toEpisodeKey({ season, episode });
      const seasonKey = toEpisodeKey({ season, episode: 0 });

      const isWatched =
        playStatesByEpisodeKey.get(episodeKey)?.watched ?? false;
      const source =
        sourcesByEpisodeKey.get(episodeKey) ??
        sourcesByEpisodeKey.get(seasonKey);
      if (!isWatched && source && hasSource(source)) {
        effects.push({ season, episode, effect: RuleEffect.Requested });
      }
    }
  }

  return effects;
}
