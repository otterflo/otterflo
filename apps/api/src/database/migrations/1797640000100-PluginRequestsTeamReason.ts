import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Discover's requests (contracts/lookups.md, "5. Discover", "Requests"): a request names the team
 * folder it is for and why, and an owner or admin can decline it.
 */
export class PluginRequestsTeamReason1797640000100 implements MigrationInterface {
    name = 'PluginRequestsTeamReason1797640000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD "team_id" uuid`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD "reason" text`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD "declined_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD "declined_by" uuid`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD CONSTRAINT "chk_plugin_requests_reason_is_null_or_char_length_reason_280" CHECK ("reason" IS NULL OR char_length("reason") <= 280)`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD CONSTRAINT "fk_plugin_requests_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD CONSTRAINT "fk_plugin_requests_declined_by" FOREIGN KEY ("declined_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP CONSTRAINT "fk_plugin_requests_declined_by"`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP CONSTRAINT "fk_plugin_requests_team_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP CONSTRAINT "chk_plugin_requests_reason_is_null_or_char_length_reason_280"`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP COLUMN "declined_by"`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP COLUMN "declined_at"`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP COLUMN "reason"`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP COLUMN "team_id"`);
    }

}
