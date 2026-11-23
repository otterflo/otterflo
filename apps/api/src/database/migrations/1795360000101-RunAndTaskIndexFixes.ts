import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Fixes from the pre-landing review:
 * - `runs.claimed_at`: when an agent worker first read a queued run's context, so a stop knows
 *   a worker has the run.
 * - `runs.ended_hook_attempts` and `runs.ended_hook_next_at`: run-ended hooks that failed are
 *   tried again later, until they succeed.
 * - `run_event_failures`: stream entries the API could not store, kept for a person to look at.
 * - Partial indexes for the leader's sweeps (queued runs, stopped runs, hooks due).
 * - `task_ids`: each task ID, bound to the team folder (share root) whose key issued it, and the
 *   file that owns it. `task_index.id_claimed_at`: when a file first claimed its ID.
 * - `task_index.event_seq` and `project_index.event_seq`: the last change event applied to a
 *   row, so an older event that comes late is ignored.
 */
export class RunAndTaskIndexFixes1795360000101 implements MigrationInterface {
    name = 'RunAndTaskIndexFixes1795360000101'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" ADD "claimed_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "ended_hook_attempts" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "ended_hook_next_at" TIMESTAMP WITH TIME ZONE`);
        // Runs that ended over a day ago were never called again before this; they stay that way.
        await queryRunner.query(
            `UPDATE "runs" SET "ended_hook_at" = "finished_at"
             WHERE "finished_at" IS NOT NULL AND "ended_hook_at" IS NULL AND "finished_at" < now() - interval '1 day'`,
        );
        // Not expressible as entity decorators (declared with synchronize: false in run.entity.ts):
        await queryRunner.query(`CREATE INDEX "idx_runs_queued_created_at" ON "runs" ("created_at") WHERE "status" = 'queued' AND "finished_at" IS NULL`);
        await queryRunner.query(`CREATE INDEX "idx_runs_stopped_updated_at" ON "runs" ("updated_at") WHERE "status" = 'stopped' AND "finished_at" IS NULL`);
        await queryRunner.query(
            `CREATE INDEX "idx_runs_ended_hook_next_at" ON "runs" ("ended_hook_next_at") WHERE "finished_at" IS NOT NULL AND "ended_hook_at" IS NULL`,
        );

        await queryRunner.query(
            `CREATE TABLE "run_event_failures" ("stream_id" text NOT NULL, "run_id" uuid, "type" text, "data" text, "error" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_run_event_failures_stream_id" PRIMARY KEY ("stream_id"))`,
        );

        await queryRunner.query(`ALTER TABLE "task_index" ADD "id_claimed_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "task_index" ADD "event_seq" bigint`);
        await queryRunner.query(`ALTER TABLE "project_index" ADD "event_seq" bigint`);
        await queryRunner.query(`UPDATE "task_index" SET "id_claimed_at" = COALESCE("created_at", "indexed_at") WHERE "task_id" IS NOT NULL`);

        await queryRunner.query(
            `CREATE TABLE "task_ids" ("workspace_id" uuid NOT NULL, "task_id" text NOT NULL, "root_id" uuid NOT NULL, "node_id" uuid, CONSTRAINT "pk_task_ids_task_id_workspace_id" PRIMARY KEY ("workspace_id", "task_id"))`,
        );
        await queryRunner.query(
            `ALTER TABLE "task_ids" ADD CONSTRAINT "fk_task_ids_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
        );
        // Each ID the index knows goes to the team whose key it has, when a file there claims it;
        // otherwise to the team folder of the oldest file that claims it (who owned it until now).
        // Its owner is the oldest file claiming it in that folder, as before.
        await queryRunner.query(
            `WITH ids AS (
               SELECT DISTINCT "workspace_id", "task_id" FROM "task_index" WHERE "task_id" IS NOT NULL
             ), bound AS (
               SELECT i."workspace_id", i."task_id", COALESCE(
                 (SELECT tm."root_id" FROM "teams" tm
                   WHERE tm."workspace_id" = i."workspace_id" AND tm."key" = split_part(i."task_id", '-', 1)
                     AND EXISTS (SELECT 1 FROM "task_index" o
                       WHERE o."workspace_id" = i."workspace_id" AND o."task_id" = i."task_id" AND o."root_id" = tm."root_id")),
                 (SELECT o."root_id" FROM "task_index" o WHERE o."workspace_id" = i."workspace_id" AND o."task_id" = i."task_id"
                   ORDER BY COALESCE(o."created_at", 'infinity'), o."node_id" LIMIT 1)
               ) AS "root_id"
               FROM ids i
             )
             INSERT INTO "task_ids" ("workspace_id", "task_id", "root_id", "node_id")
             SELECT b."workspace_id", b."task_id", b."root_id",
               (SELECT o."node_id" FROM "task_index" o
                 WHERE o."workspace_id" = b."workspace_id" AND o."task_id" = b."task_id" AND o."root_id" = b."root_id"
                 ORDER BY COALESCE(o."created_at", 'infinity'), o."node_id" LIMIT 1)
             FROM bound b`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "task_ids" DROP CONSTRAINT "fk_task_ids_workspace_id"`);
        await queryRunner.query(`DROP TABLE "task_ids"`);
        await queryRunner.query(`ALTER TABLE "project_index" DROP COLUMN "event_seq"`);
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "event_seq"`);
        await queryRunner.query(`ALTER TABLE "task_index" DROP COLUMN "id_claimed_at"`);
        await queryRunner.query(`DROP TABLE "run_event_failures"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_ended_hook_next_at"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_stopped_updated_at"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_queued_created_at"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "ended_hook_next_at"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "ended_hook_attempts"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "claimed_at"`);
    }

}
