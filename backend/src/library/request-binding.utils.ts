import type { EntityManager } from '@mikro-orm/sqlite';
import { RequestBinding } from './request-binding.entity.js';

/**
 * The files among the given ones that a request holds: those a binding
 * has. A managed file that is not held is the cleanup's to delete.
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
