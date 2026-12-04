import { Migration } from '@mikro-orm/migrations';

export class Migration20261204224116 extends Migration {
  override name = 'Migration20261204224116';

  override up(): void | Promise<void> {
    // The requests module runs these jobs from now on, and a type names
    // the module that runs it. The queued ones are renamed, not dropped: a
    // queued reconcile of a request that has a binding is not found again
    // by the sweep at boot. The rows that ran are renamed with them.
    this.addSql(`
      update jobs
      set type = 'requests.reconcileBinding',
        dedupe_key = replace(
          dedupe_key,
          'library.reconcileBinding:',
          'requests.reconcileBinding:'
        )
      where type = 'library.reconcileBinding';
    `);
    this.addSql(`
      update jobs
      set type = 'requests.importTorrentItem',
        dedupe_key = replace(
          dedupe_key,
          'library.importTorrentItem:',
          'requests.importTorrentItem:'
        )
      where type = 'library.importTorrentItem';
    `);
    this.addSql(`
      update jobs
      set type = 'requests.sweepRequests',
        dedupe_key = 'requests.sweepRequests',
        lock_key = 'requests'
      where type = 'library.sweepRequests';
    `);
  }

  override down(): void | Promise<void> {
    this.addSql(`
      update jobs
      set type = 'library.reconcileBinding',
        dedupe_key = replace(
          dedupe_key,
          'requests.reconcileBinding:',
          'library.reconcileBinding:'
        )
      where type = 'requests.reconcileBinding';
    `);
    this.addSql(`
      update jobs
      set type = 'library.importTorrentItem',
        dedupe_key = replace(
          dedupe_key,
          'requests.importTorrentItem:',
          'library.importTorrentItem:'
        )
      where type = 'requests.importTorrentItem';
    `);
    this.addSql(`
      update jobs
      set type = 'library.sweepRequests',
        dedupe_key = 'library.sweepRequests',
        lock_key = 'library'
      where type = 'requests.sweepRequests';
    `);
  }
}
