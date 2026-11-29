import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The sandbox time records still to report to Otterflo Cloud (contracts/run-locations.md, "Usage
 * records"): the reporter reads the oldest unsent ones every minute, so they keep an index of
 * their own while the sent ones grow.
 */
export class SandboxRecordsUnsent1795924300100 implements MigrationInterface {
  name = 'SandboxRecordsUnsent1795924300100';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE INDEX "idx_sandbox_usage_records_unsent" ON "sandbox_usage_records" ("at") WHERE "sent_at" IS NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."idx_sandbox_usage_records_unsent"`);
  }
}
