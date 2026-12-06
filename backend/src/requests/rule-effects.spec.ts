import { MediaType } from '../common/common.dto.js';
import { RequestSource } from './request-source.entity.js';
import { getRuleEffects } from './rule-effects.js';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-06-01T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * HOUR);

/** Two seasons of three episodes, in watch order */
const EPISODES = [1, 2].flatMap((season) =>
  [1, 2, 3].map((episode) => ({ season, episode })),
);

const watched = (season: number, episode: number, watchedAt?: Date) => ({
  season,
  episode,
  watched: true,
  watchedAt,
});

/** A release picked for a season, or with an episode for the episode alone */
const source = (season: number, episode = 0) =>
  ({
    mediaType: MediaType.Series,
    season,
    episode,
    kind: 'torrent',
    infoHash: 'a'.repeat(40),
    title: 'release',
    indexer: 'test',
    size: 1,
  }) as RequestSource;
const EVERY_SEASON = [source(1), source(2)];

const effects = (
  rule: { keepNext?: number; keepWatched?: number; keepWatchedHours?: number },
  playStates: ReturnType<typeof watched>[],
  sources: RequestSource[] = EVERY_SEASON,
) =>
  getRuleEffects({
    rule: {
      keepNext: null,
      keepWatched: null,
      keepWatchedHours: null,
      ...rule,
    },
    episodeRefs: EPISODES,
    playStates,
    sources,
    now: NOW,
  }).map((e) => `S${e.season}E${e.episode} ${e.effect}`);

describe('getRuleEffects', () => {
  it('does nothing without a limit', () => {
    expect(effects({}, [watched(1, 1), watched(1, 2)])).toEqual([]);
  });

  it('requests the next episode and the ones after it, across seasons', () => {
    expect(effects({ keepNext: 2 }, [])).toEqual([
      'S1E1 requested',
      'S1E2 requested',
    ]);
    expect(effects({ keepNext: 2 }, [watched(1, 1), watched(1, 2)])).toEqual([
      'S1E3 requested',
      'S2E1 requested',
    ]);
    // An episode in progress is not watched
    expect(
      effects({ keepNext: 1 }, [{ ...watched(1, 1), watched: false }]),
    ).toEqual(['S1E1 requested']);
  });

  it('requests only the episodes that have a source, which take their place all the same', () => {
    expect(effects({ keepNext: 2 }, [], [])).toEqual([]);
    expect(effects({ keepNext: 2 }, [], [source(1, 2)])).toEqual([
      'S1E2 requested',
    ]);
    // A source past the next episodes is for later
    expect(effects({ keepNext: 2 }, [], [source(2)])).toEqual([]);
  });

  it('requests an episode whose source is a quality profile that has selected no release yet', () => {
    const qualityProfileSource = (season: number, episode = 0) =>
      ({
        mediaType: MediaType.Series,
        season,
        episode,
        kind: 'quality-profile',
        qualityProfileId: 'hd',
      }) as RequestSource;

    expect(effects({ keepNext: 2 }, [], [qualityProfileSource(1, 2)])).toEqual([
      'S1E2 requested',
    ]);
    expect(effects({ keepNext: 2 }, [], [qualityProfileSource(1)])).toEqual([
      'S1E1 requested',
      'S1E2 requested',
    ]);
    // A torrent source without its release is no source yet
    expect(
      effects(
        { keepNext: 2 },
        [],
        [{ ...source(1), infoHash: undefined } as RequestSource],
      ),
    ).toEqual([]);
  });

  it('goes by the first unwatched episode, whatever is watched after it', () => {
    // The second episode was skipped: it stays the next one, and the watched
    // ones after it take their place without a request
    const playStates = [watched(1, 1), watched(1, 3), watched(2, 1)];
    expect(effects({ keepNext: 3 }, playStates)).toEqual(['S1E2 requested']);
    expect(effects({ keepNext: 1, keepWatchedHours: 1 }, playStates)).toEqual([
      'S1E1 deleted',
      'S1E2 requested',
    ]);
  });

  it('deletes before the episodes that precede the next one', () => {
    const playStates = [watched(1, 1), watched(1, 2), watched(1, 3)];
    expect(effects({ keepWatched: 1 }, playStates)).toEqual([
      'S1E1 deleted',
      'S1E2 deleted',
    ]);
    expect(effects({ keepWatched: 3 }, playStates)).toEqual([]);
    expect(effects({ keepWatched: 5 }, playStates)).toEqual([]);
  });

  it('takes the next episode to come after the last one when every episode is watched', () => {
    const playStates = EPISODES.map((e) => watched(e.season, e.episode));
    expect(effects({ keepNext: 2, keepWatched: 1 }, playStates)).toEqual([
      'S1E1 deleted',
      'S1E2 deleted',
      'S1E3 deleted',
      'S2E1 deleted',
      'S2E2 deleted',
    ]);
  });

  it('leaves the episodes watched within the hours limit', () => {
    const playStates = [
      watched(1, 1, hoursAgo(30)),
      watched(1, 2, hoursAgo(20)),
      // Marked watched before the time was stored: watched long ago
      watched(1, 3),
    ];
    expect(effects({ keepWatchedHours: 24 }, playStates)).toEqual([
      'S1E1 deleted',
      'S1E3 deleted',
    ]);
    // Either limit keeps a request
    expect(
      effects({ keepWatched: 1, keepWatchedHours: 24 }, playStates),
    ).toEqual(['S1E1 deleted']);
  });

  it('treats a movie as its one episode', () => {
    const movie = (playStates: ReturnType<typeof watched>[]) =>
      getRuleEffects({
        rule: { keepNext: null, keepWatched: null, keepWatchedHours: 12 },
        episodeRefs: [{ season: 0, episode: 0 }],
        playStates,
        sources: [],
        now: NOW,
      }).map((e) => e.effect);

    expect(movie([])).toEqual([]);
    expect(movie([watched(0, 0, hoursAgo(6))])).toEqual([]);
    expect(movie([watched(0, 0, hoursAgo(24))])).toEqual(['deleted']);
  });
});
