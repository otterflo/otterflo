import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Memory's recall (contracts/memory.md, "recall"): task runs' summaries in search, as the kind
 * `run`; and `run_roots.chats`, the chats a run's `recall` returned messages from, so its later
 * messages record them in `source_chats` ("Hidden parts").
 */
export class MemoryRecall1796606100000 implements MigrationInterface {
    name = 'MemoryRecall1796606100000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "search_documents" DROP CONSTRAINT "chk_search_documents_kind_in_file_task_comment_chat_message"`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD CONSTRAINT "chk_search_documents_kind_in_file_task_comment_chat_message_run" CHECK ("kind" IN ('file', 'task', 'comment', 'chat', 'message', 'run'))`);
        await queryRunner.query(`ALTER TABLE "run_roots" ADD "chats" uuid array NOT NULL DEFAULT '{}'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_roots" DROP COLUMN "chats"`);
        await queryRunner.query(`DELETE FROM "search_documents" WHERE "kind" = 'run'`);
        await queryRunner.query(`ALTER TABLE "search_documents" DROP CONSTRAINT "chk_search_documents_kind_in_file_task_comment_chat_message_run"`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD CONSTRAINT "chk_search_documents_kind_in_file_task_comment_chat_message" CHECK ("kind" IN ('file', 'task', 'comment', 'chat', 'message'))`);
    }
}
