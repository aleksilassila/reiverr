import { Migration } from '@mikro-orm/migrations';

const NOW = `cast(strftime('%s', 'now') as integer) * 1000`;

export class Migration20261204223147 extends Migration {
  override name = 'Migration20261204223147';

  override up(): void | Promise<void> {
    // Since when no request holds a file, null while one does: what the
    // library is told from now on, in place of reading the bindings
    this.addSql(`
      alter table media_file
      add column unheld_since datetime null;
    `);
    this.addSql(`
      update media_file
      set unheld_since = ${NOW}
      where not exists (
        select 1 from request_binding
        where request_binding.media_file_id = media_file.id
      );
    `);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table media_file drop column unheld_since;`);
  }
}
