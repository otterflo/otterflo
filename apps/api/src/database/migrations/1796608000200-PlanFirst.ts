import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Plan first (contracts/agent-runs.md, "Plan first"): a run's plan state (`runs.plan_status`:
 * null for a run that doesn't plan first, `planning` until its plan is approved, then `approved`),
 * and a routine's choice to start its runs that way (`routines.plan_first`).
 */
export class PlanFirst1796608000200 implements MigrationInterface {
    name = 'PlanFirst1796608000200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" ADD "plan_status" text`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_runs_plan_status_in_planning_approved" CHECK ("plan_status" IN ('planning', 'approved'))`);
        await queryRunner.query(`ALTER TABLE "routines" ADD "plan_first" boolean NOT NULL DEFAULT false`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "routines" DROP COLUMN "plan_first"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "chk_runs_plan_status_in_planning_approved"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "plan_status"`);
    }
}
