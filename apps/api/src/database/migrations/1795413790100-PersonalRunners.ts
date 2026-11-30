import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A person's own Mac (contracts/remote-runners.md, "A person's Mac"): a runner with a person,
 * `personal_user_id`, which takes only that person's own task and chat runs, and `when_away`,
 * what its person's waiting runs offer while the Mac sleeps. A workspace's runners keep their
 * names unique among themselves; a person's Macs among that person's Macs.
 */
export class PersonalRunners1795413790100 implements MigrationInterface {
    name = 'PersonalRunners1795413790100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runners" ADD "personal_user_id" uuid`);
        await queryRunner.query(`ALTER TABLE "runners" ADD "when_away" text`);
        await queryRunner.query(`ALTER TABLE "runners" ADD CONSTRAINT "chk_runners_when_away_in_ask_wait" CHECK ("when_away" IS NULL OR "when_away" IN ('ask', 'wait'))`);
        await queryRunner.query(`ALTER TABLE "runners" ADD CONSTRAINT "fk_runners_personal_user_id" FOREIGN KEY ("personal_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`DROP INDEX "public"."uq_runners_workspace_id_lower_name"`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_runners_workspace_id_lower_name" ON "runners" ("workspace_id", lower("name")) WHERE "revoked_at" IS NULL AND "personal_user_id" IS NULL`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_runners_workspace_id_personal_user_id_lower_name" ON "runners" ("workspace_id", "personal_user_id", lower("name")) WHERE "revoked_at" IS NULL AND "personal_user_id" IS NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."uq_runners_workspace_id_personal_user_id_lower_name"`);
        // Macs have no place among the workspace's runners: their names may clash with them.
        await queryRunner.query(`DELETE FROM "runners" WHERE "personal_user_id" IS NOT NULL`);
        await queryRunner.query(`DROP INDEX "public"."uq_runners_workspace_id_lower_name"`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_runners_workspace_id_lower_name" ON "runners" ("workspace_id", lower("name")) WHERE "revoked_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "runners" DROP CONSTRAINT "fk_runners_personal_user_id"`);
        await queryRunner.query(`ALTER TABLE "runners" DROP CONSTRAINT "chk_runners_when_away_in_ask_wait"`);
        await queryRunner.query(`ALTER TABLE "runners" DROP COLUMN "when_away"`);
        await queryRunner.query(`ALTER TABLE "runners" DROP COLUMN "personal_user_id"`);
    }

}
