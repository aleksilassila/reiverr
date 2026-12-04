/**
 * What holds between the rows of requests, the library and downloads once
 * the jobs have run. Nothing in the database enforces it: the modules
 * refer to each other's rows by id, without foreign keys, and the library
 * keeps the rows in line. Each query selects the rows that break its rule.
 */
const INVARIANTS: Record<string, string> = {
  'a binding has a file, a torrent item or an error': `
    select request_id as id from request_binding
    where media_file_id is null and torrent_item_id is null and error is null`,
  'a binding is of a request that exists': `
    select b.request_id as id from request_binding b
    where not exists (select 1 from request r where r.id = b.request_id)`,
  'a file a binding has is in the index': `
    select b.request_id as id from request_binding b
    where b.media_file_id is not null
      and not exists (select 1 from media_file f where f.id = b.media_file_id)`,
  'a torrent item a binding waits for is wanted': `
    select b.request_id as id from request_binding b
    where b.torrent_item_id is not null
      and not exists (
        select 1 from torrent_item i
        where i.id = b.torrent_item_id and i.released_at is null)`,
  'a wanted torrent item is waited for by a binding': `
    select i.id as id from torrent_item i
    where i.released_at is null
      and not exists (
        select 1 from request_binding b where b.torrent_item_id = i.id)`,
  'only a binding that waits for a torrent item has pending bytes': `
    select request_id as id from request_binding
    where pending_bytes is not null and torrent_item_id is null`,
  'only a binding with an error has an error message': `
    select request_id as id from request_binding
    where error_message is not null and error is null`,
  'a file a binding has is held': `
    select f.id as id from media_file f
    where f.unheld_since is not null
      and exists (
        select 1 from request_binding b where b.media_file_id = f.id)`,
  'a file no binding has is not held': `
    select f.id as id from media_file f
    where f.unheld_since is null
      and not exists (
        select 1 from request_binding b where b.media_file_id = f.id)`,
};

/**
 * Fails with the rules that are broken and the rows that break them. To be
 * called when no job is queued or running, as after `JobsService.drain()`:
 * between a change and the job that follows it the rows may be behind.
 */
export async function assertInvariants(em: {
  execute(query: string): Promise<unknown>;
}): Promise<void> {
  const broken: string[] = [];
  for (const [rule, query] of Object.entries(INVARIANTS)) {
    const rows = (await em.execute(query)) as { id: string }[];
    if (rows.length) {
      broken.push(`${rule}: ${rows.map((row) => row.id).join(', ')}`);
    }
  }

  if (broken.length) {
    throw new Error(`Broken invariants:\n${broken.join('\n')}`);
  }
}
