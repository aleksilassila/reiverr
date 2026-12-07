/**
 * What holds between the rows of requests, the library and downloads, and
 * within the rows of the sources and of what the quality profiles selected,
 * once the jobs have run. Nothing in the database enforces it: the modules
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
  'a quality profile source has its quality profile, and no release or file of its own': `
    select id from request_source
    where kind = 'quality-profile'
      and (quality_profile_id is null or media_file_id is not null
        or info_hash is not null or title is not null or indexer is not null
        or size is not null or magnet_url is not null or torrent_file is not null)`,
  'only a quality profile source has a quality profile': `
    select id from request_source
    where kind <> 'quality-profile' and quality_profile_id is not null`,
  'a rule has its marker exactly when it has an upcoming quality profile': `
    select id from request_rule
    where (upcoming_quality_profile_id is null)
      <> (upcoming_after_season is null and upcoming_after_episode is null)
      or (upcoming_after_season is null) <> (upcoming_after_episode is null)`,
  'a rule has a limit or an upcoming quality profile': `
    select id from request_rule
    where keep_next is null and keep_watched is null
      and keep_watched_hours is null and upcoming_quality_profile_id is null`,
  'a quality profile release has all of its release columns or none': `
    select id from quality_profile_release
    where (info_hash is null or title is null or indexer is null or size is null)
      and (info_hash is not null or title is not null or indexer is not null
        or size is not null or magnet_url is not null or torrent_file is not null)`,
  'a quality profile release with a release waits for none': `
    select id from quality_profile_release
    where info_hash is not null and wait_until is not null`,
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
