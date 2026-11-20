import { Migration } from '@mikro-orm/migrations';

export class Migration20261121150000 extends Migration {
  override name = 'Migration20261121150000';

  override up(): void | Promise<void> {
    // A request is a download from now on: download ahead makes the requests
    // of the next episodes itself, so the ones it held back go, and their
    // sources stay for the rule to make them again
    this.addSql(`
      delete from request
      where needed_since is null
        and exists (
          select 1 from request_rule
          where request_rule.user_id = request.user_id
            and request_rule.media_type = request.media_type
            and request_rule.tmdb_id = request.tmdb_id
            and request_rule.keep_next is not null
        );
    `);
    this.addSql(`alter table request drop column needed_since;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`
      alter table request
      add column needed_since datetime null;
    `);
    this.addSql(`update request set needed_since = created_at;`);
  }
}
