import type { EntityManager } from '@mikro-orm/sqlite';
import { RequestBinding } from './request-binding.entity.js';

/**
 * The files among the given ones that a request holds: those a binding
 * has. The fulfilment tells the library, which leaves a held file to its
 * requests and deletes a managed one that is not held at the cleanup.
 */
export async function findHeldFileIds(
  em: EntityManager,
  mediaFileIds: string[],
): Promise<Set<string>> {
  if (!mediaFileIds.length) return new Set();

  const bindings = await em.find(
    RequestBinding,
    { mediaFileId: { $in: mediaFileIds } },
    { fields: ['mediaFileId'] },
  );

  return new Set(bindings.map((binding) => binding.mediaFileId));
}

/**
 * What the download of an episode from a release is expected to take: the
 * whole release for a torrent picked for the episode, its share of the
 * season for a season torrent, and the whole release again when the number
 * of episodes of the season is not known
 */
export function expectedBytes(
  releaseSize: number,
  forEpisode: boolean,
  episodesInSeason: number | undefined,
): number {
  return forEpisode || !episodesInSeason
    ? releaseSize
    : Math.ceil(releaseSize / episodesInSeason);
}
