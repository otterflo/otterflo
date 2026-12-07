import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Agents a run starts on its person's own plan (contracts/run-locations.md, "Agents a run starts on
 * your plan"; contracts/agent-swarms.md, "Plans"): a person's "Agents my runs start may use my plan"
 * in their run order, off by default, and a plan helper's place, kept on its row from the start its
 * person answered, so a helper that waits for a place starts there later.
 */
export class PlanHelpers1796507000200 implements MigrationInterface {
    name = 'PlanHelpers1796507000200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_orders" ADD "helpers_on_my_plan" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "swarm_helpers" ADD "plan" jsonb`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "swarm_helpers" DROP COLUMN "plan"`);
        await queryRunner.query(`ALTER TABLE "run_orders" DROP COLUMN "helpers_on_my_plan"`);
    }

}
