import { Migration } from '@mikro-orm/migrations';

/**
 * Quality profiles as a source of requests: a source row can name a quality
 * profile in place of a release, what a quality profile selected for a
 * season, an episode or a movie is a row of the server's, and the rule of a
 * series can have a quality profile for the episodes TMDB adds later, with
 * the last episode it has looked at.
 */
export class Migration20261206232132 extends Migration {
  override name = 'Migration20261206232132';

  override up(): void | Promise<void> {
    this.addSql(`
      create table quality_profile_release (
        id text not null primary key,
        quality_profile_id text not null,
        media_type text not null,
        tmdb_id text not null,
        season integer not null,
        episode integer not null,
        info_hash text null,
        title text null,
        indexer text null,
        size integer null,
        magnet_url text null,
        torrent_file blob null,
        searched_at datetime null,
        wait_until datetime null,
        rejected_info_hashes json not null,
        created_at datetime not null
      );
    `);
    this.addSql(`
      create unique index quality_profile_release_quality_profile_id_media_type_tmdb_id_season_episode_unique
      on quality_profile_release (quality_profile_id, media_type, tmdb_id, season, episode);
    `);

    this.addSql(`
      alter table request_source
      add column quality_profile_id text null;
    `);

    this.addSql(`
      alter table request_rule
      add column upcoming_quality_profile_id text null;
    `);
    this.addSql(`
      alter table request_rule
      add column upcoming_after_season integer null;
    `);
    this.addSql(`
      alter table request_rule
      add column upcoming_after_episode integer null;
    `);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists quality_profile_release;`);

    // A rule that had only an upcoming quality profile has nothing left
    this.addSql(`
      delete from request_rule
      where keep_next is null
        and keep_watched is null
        and keep_watched_hours is null;
    `);
    this.addSql(`
      alter table request_rule
      drop column upcoming_quality_profile_id;
    `);
    this.addSql(`
      alter table request_rule
      drop column upcoming_after_season;
    `);
    this.addSql(`
      alter table request_rule
      drop column upcoming_after_episode;
    `);

    // A source of a kind that nothing reads any more
    this.addSql(`
      delete from request_source
      where kind = 'quality-profile';
    `);
    this.addSql(`
      alter table request_source
      drop column quality_profile_id;
    `);
  }
}
