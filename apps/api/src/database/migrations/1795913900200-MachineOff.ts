import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A cloud machine's grace while machines are off (contracts/agent-runs.md, "Turned off"): since
 * when, and why (the server or the workspace). Forgotten after 7 days still off.
 */
export class MachineOff1795913900200 implements MigrationInterface {
    name = 'MachineOff1795913900200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "machines" ADD "off_since" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "machines" ADD "off_reason" text`);
        await queryRunner.query(`ALTER TABLE "machines" ADD CONSTRAINT "chk_machi_off_reason_is_null_or_off_reason_in_server_workspace" CHECK ("off_reason" IS NULL OR "off_reason" IN ('server', 'workspace'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "machines" DROP CONSTRAINT "chk_machi_off_reason_is_null_or_off_reason_in_server_workspace"`);
        await queryRunner.query(`ALTER TABLE "machines" DROP COLUMN "off_reason"`);
        await queryRunner.query(`ALTER TABLE "machines" DROP COLUMN "off_since"`);
    }
}
