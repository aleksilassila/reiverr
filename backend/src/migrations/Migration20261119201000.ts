import { Migration } from '@mikro-orm/migrations';

export class Migration20261119201000 extends Migration {
  override name = 'Migration20261119201000';

  override up(): void | Promise<void> {
    this.addSql(`
      alter table request
      add column pinned integer not null default false;
    `);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table request drop column pinned;`);
  }
}
