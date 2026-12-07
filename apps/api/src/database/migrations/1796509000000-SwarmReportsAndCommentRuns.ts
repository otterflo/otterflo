import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The rest of the agents screens (contracts/agent-swarms.md, "A lead that stays", "What people see"):
 * - `chat_messages.report`: a report of an agent a chat run started, one per helper run that ended
 *   (`source` `report`); `report_run_id` is that run, unique among reports, so a report is kept once.
 *   The source check allows `report` (renamed, as it no longer lists only posts and final answers).
 * - `task_comments.run_id` and `file_comments.run_id`: the run whose token wrote a comment, so screens
 *   say "OpenCode, started by Claude Code for Alex Morgan". Older comments, and people's, have none.
 */
export class SwarmReportsAndCommentRuns1796509000000 implements MigrationInterface {
    name = 'SwarmReportsAndCommentRuns1796509000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "report" jsonb`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "report_run_id" uuid`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_chat_messages_report_run_id" ON "chat_messages" ("report_run_id") WHERE "report_run_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP CONSTRAINT "chk_chat_messages_source_in_post_final_answer"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD CONSTRAINT "chk_chat_messages_source_in_post_final_answer_report" CHECK ("source" IS NULL OR "source" IN ('post', 'final_answer', 'report'))`);
        await queryRunner.query(`ALTER TABLE "task_comments" ADD "run_id" uuid`);
        await queryRunner.query(`ALTER TABLE "file_comments" ADD "run_id" uuid`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "file_comments" DROP COLUMN "run_id"`);
        await queryRunner.query(`ALTER TABLE "task_comments" DROP COLUMN "run_id"`);
        await queryRunner.query(`DELETE FROM "chat_messages" WHERE "source" = 'report'`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP CONSTRAINT "chk_chat_messages_source_in_post_final_answer_report"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD CONSTRAINT "chk_chat_messages_source_in_post_final_answer" CHECK ("source" IS NULL OR "source" IN ('post', 'final_answer'))`);
        await queryRunner.query(`DROP INDEX "public"."uq_chat_messages_report_run_id"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "report_run_id"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "report"`);
    }

}
