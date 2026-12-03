import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Repo work in every conversation (contracts/github.md, "Repo work in every conversation"): a
 * chat's branch per repo (`github_task_branches.chat_id`, null for a task's; exactly one of
 * `task_id` and `chat_id` is set), and the watch on a pull request Otterflo opened ("Watching a
 * pull request"): whether it is on, why it stopped, its wakes, and the events waiting to wake it.
 */
export class ConversationBranches1796110000000 implements MigrationInterface {
    name = 'ConversationBranches1796110000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "github_task_branches" ALTER COLUMN "task_id" DROP NOT NULL`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "chat_id" uuid`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD CONSTRAINT "chk_g_t_b_task_id_or_chat_id" CHECK (("task_id" IS NULL) <> ("chat_id" IS NULL))`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD CONSTRAINT "uq_github_task_branches_chat_id_mount_id" UNIQUE ("mount_id", "chat_id")`);
        await queryRunner.query(`CREATE INDEX "idx_github_task_branches_chat_id" ON "github_task_branches" ("chat_id") `);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD CONSTRAINT "fk_github_task_branches_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "watch" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "watch_stopped_reason" text`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD CONSTRAINT "chk_g_t_b_watch_stopped_reason" CHECK ("watch_stopped_reason" IS NULL OR "watch_stopped_reason" IN ('merged', 'closed', 'no_progress', 'turned_off', 'no_access'))`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "watch_wakes" integer NOT NULL DEFAULT 0`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "watch_idle_wakes" integer NOT NULL DEFAULT 0`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "watch_pending" jsonb`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "watch_due_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "watch_run_id" uuid`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "watch_note" text`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "watch_conflict" text`);
        await queryRunner.query(`CREATE INDEX "idx_github_task_branches_watch_due_at" ON "github_task_branches" ("watch_due_at") WHERE "watch_pending" IS NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_github_task_branches_watch_due_at"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "watch_conflict"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "watch_note"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "watch_run_id"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "watch_due_at"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "watch_pending"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "watch_idle_wakes"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "watch_wakes"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP CONSTRAINT "chk_g_t_b_watch_stopped_reason"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "watch_stopped_reason"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "watch"`);

        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP CONSTRAINT "fk_github_task_branches_chat_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_github_task_branches_chat_id"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP CONSTRAINT "uq_github_task_branches_chat_id_mount_id"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP CONSTRAINT "chk_g_t_b_task_id_or_chat_id"`);
        // A chat's branches have no task: they go with the column.
        await queryRunner.query(`DELETE FROM "github_task_branches" WHERE "task_id" IS NULL`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "chat_id"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ALTER COLUMN "task_id" SET NOT NULL`);
    }

}
