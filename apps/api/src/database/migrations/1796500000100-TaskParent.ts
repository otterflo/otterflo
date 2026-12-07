import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A task's `parent` (contracts/tasks-api.md; contracts/agent-swarms.md, "Task"): the task whose run
 * started this one's agent, written only by start_helpers. `task_index.parent` holds it, with a
 * partial index for `GET /v1/workspaces/:id/tasks?parent=DEV-12`. Rows fill it in as their files are
 * next indexed; no task file had the key before.
 */
export class TaskParent1796500000100 implements MigrationInterface {
    name = 'TaskParent1796500000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "task_index" ADD "parent" text`);
        await queryRunner.query(`CREATE INDEX "idx_task_index_workspace_id_parent" ON "task_index" ("workspace_id", "parent") WHERE "parent" IS NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_task_index_workspace_id_parent"`);
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "parent"`);
    }

}
