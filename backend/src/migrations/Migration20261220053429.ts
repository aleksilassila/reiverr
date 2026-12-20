import { Migration } from '@mikro-orm/migrations';

export class Migration20261220053429 extends Migration {
  override name = 'Migration20261220053429';

  override up(): void | Promise<void> {
    this.addSql(`alter table \`user\` add column \`oidc_subject\` text null;`);
    this.addSql(
      `create unique index \`user_oidc_subject_unique\` on \`user\` (\`oidc_subject\`);`,
    );
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index \`user_oidc_subject_unique\`;`);
    this.addSql(`alter table \`user\` drop column \`oidc_subject\`;`);
  }
}
