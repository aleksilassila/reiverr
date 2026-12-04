import { randomUUID } from 'node:crypto';
import { MediaType, Pair } from '../common/common.dto.js';
import { Transaction } from '../common/transaction.utils.js';
import { RequestSource } from './request-source.entity.js';
import type { MediaRequest } from './request.entity.js';

/** A release as a user picked it, resolved: what downloads needs to get the torrent */
interface SelectedRelease {
  infoHash: string;
  title: string;
  indexer: string;
  size: number;
  magnetUrl?: string;
  torrentFile?: Buffer;
}

/**
 * Where the request of a user for an episode or a movie gets its file: the
 * release the user picked, or a file in the library
 */
export type ResolvedSource =
  | {
      kind: 'torrent';
      release: SelectedRelease;
      /**
       * The torrent was picked for this episode alone, or for the movie, so
       * its only video is the episode, whatever the file is called
       */
      forEpisode: boolean;
    }
  | { kind: 'file'; mediaFileId: string };

/** What a source row gives the requests of its target: nothing while a torrent source has no release */
export function resolvedOf(source: RequestSource): ResolvedSource | undefined {
  if (source.kind === 'file') {
    return source.mediaFileId == null
      ? undefined
      : { kind: 'file', mediaFileId: source.mediaFileId };
  }

  const { infoHash, title, indexer, size, magnetUrl, torrentFile } = source;
  if (infoHash == null || title == null || indexer == null || size == null) {
    return undefined;
  }

  return {
    kind: 'torrent',
    release: {
      infoHash,
      title,
      indexer,
      size,
      magnetUrl: magnetUrl ?? undefined,
      torrentFile: torrentFile ?? undefined,
    },
    forEpisode: source.mediaType === MediaType.Movie || source.episode !== 0,
  };
}

/** The source of an episode among the sources of its title: the episode's own, else its season's (episode 0). A movie is episode 0 of season 0. */
export function resolvedSourceOf(
  sources: RequestSource[],
  season: number,
  episode: number,
): ResolvedSource | undefined {
  const source =
    sources.find((s) => s.season === season && s.episode === episode) ??
    sources.find((s) => s.season === season && s.episode === 0);

  return source && resolvedOf(source);
}

/** A request is active when it is approved and has a source: what the fulfilment acts on */
export const isActive = (request: {
  approved: boolean;
  source?: ResolvedSource;
}): boolean => request.approved && !!request.source;

/** Makes a source what the requests of its target get their files from, in place of the one they had */
export async function writeSource(
  tx: Transaction,
  source: Omit<RequestSource, 'id' | 'createdAt'>,
): Promise<void> {
  const { userId, mediaType, tmdbId, season, episode } = source;
  await tx.nativeDelete(RequestSource, {
    userId,
    mediaType,
    tmdbId,
    season,
    episode,
  });
  await tx.insert(RequestSource, {
    ...source,
    id: randomUUID(),
    createdAt: new Date(),
  });
}

export const pairOf = ({
  userId,
  mediaType,
  tmdbId,
}: Pick<MediaRequest, 'userId' | 'mediaType' | 'tmdbId'>): Pair => ({
  userId,
  mediaType,
  tmdbId,
});

/** The movie or the episode a request is for, as the files of the library are keyed */
export const mediaOf = ({
  mediaType,
  tmdbId,
  season,
  episode,
}: Pick<MediaRequest, 'mediaType' | 'tmdbId' | 'season' | 'episode'>) => ({
  mediaType,
  tmdbId,
  season,
  episode,
});
