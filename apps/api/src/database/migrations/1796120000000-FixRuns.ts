import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Fix with agent (contracts/agent-runs.md, "Fix with agent"): a run of kind `fix`, the built-in
 * agent repairing one file that reads as broken, with no chat and no task.
 */
export class FixRuns1796120000000 implements MigrationInterface {
    name = 'FixRuns1796120000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "chk_runs_kind_in_chat_task"`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_runs_kind_in_chat_task_fix" CHECK ("kind" IN ('chat', 'task', 'fix'))`);
        // One fix at a time per file: the active fix runs, by the file they may change.
        await queryRunner.query(`CREATE INDEX "idx_runs_fix_node_active" ON "runs" ("workspace_id", (("write_scope" ->> 'nodeId'))) WHERE "kind" = 'fix' AND "status" IN ('queued', 'running', 'waiting_approval')`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_runs_fix_node_active"`);
        await queryRunner.query(`DELETE FROM "runs" WHERE "kind" = 'fix'`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "chk_runs_kind_in_chat_task_fix"`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_runs_kind_in_chat_task" CHECK ("kind" IN ('chat', 'task'))`);
    }

}
