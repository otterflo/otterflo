import { MigrationInterface, QueryRunner } from "typeorm";

/** A run's mode: Ask before changes (the default), Accept edits or Full access. */
export class RunModes1795329967700 implements MigrationInterface {
    name = 'RunModes1795329967700'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" ADD "mode" text NOT NULL DEFAULT 'ask_before_changes'`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_runs_mode_in_ask_before_changes_accept_edits_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'full_access'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "chk_runs_mode_in_ask_before_changes_accept_edits_full_access"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "mode"`);
    }

}
