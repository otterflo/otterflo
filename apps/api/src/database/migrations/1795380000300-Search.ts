import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Search (contracts/search.md):
 * - `search_documents`: the index. One row per part of a file, task file, comment, chat title or
 *   chat message, with a `tsvector` (GIN). Rows go with their workspace, chat, message or comment.
 * - `search_state`: per workspace, the index format it was backfilled with, and the lease that
 *   keeps two API instances from backfilling it at once.
 */
export class Search1795380000300 implements MigrationInterface {
    name = 'Search1795380000300'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "search_documents" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "kind" text NOT NULL, "source_id" text NOT NULL, "part" integer NOT NULL DEFAULT 0, "node_id" uuid, "root_id" uuid, "chat_id" uuid, "message_id" uuid, "comment_id" uuid, "task_id" text, "title" text NOT NULL DEFAULT '', "path" text, "body" text NOT NULL DEFAULT '', "tsv" tsvector NOT NULL, "version" integer, "event_seq" bigint, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, "indexed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_search_documents_kind_part_source_id" UNIQUE ("kind", "source_id", "part"), CONSTRAINT "chk_search_documents_kind_in_file_task_comment_chat_message" CHECK ("kind" IN ('file', 'task', 'comment', 'chat', 'message')), CONSTRAINT "pk_search_documents_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_search_documents_tsv" ON "search_documents" USING gin ("tsv")`);
        await queryRunner.query(`CREATE INDEX "idx_search_documents_kind_workspace_id" ON "search_documents" ("workspace_id", "kind") `);
        await queryRunner.query(`CREATE INDEX "idx_search_documents_node_id" ON "search_documents" ("node_id") `);
        await queryRunner.query(`CREATE INDEX "idx_search_documents_task_id_workspace_id" ON "search_documents" ("workspace_id", "task_id") `);
        await queryRunner.query(`CREATE INDEX "idx_search_documents_chat_id" ON "search_documents" ("chat_id") `);
        await queryRunner.query(`CREATE INDEX "idx_search_documents_message_id" ON "search_documents" ("message_id") `);
        await queryRunner.query(`CREATE INDEX "idx_search_documents_comment_id" ON "search_documents" ("comment_id") `);
        await queryRunner.query(`CREATE TABLE "search_state" ("workspace_id" uuid NOT NULL, "index_version" integer NOT NULL DEFAULT 0, "backfilled_at" TIMESTAMP WITH TIME ZONE, "lease_until" TIMESTAMP WITH TIME ZONE, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_search_state_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD CONSTRAINT "fk_search_documents_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD CONSTRAINT "fk_search_documents_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD CONSTRAINT "fk_search_documents_message_id" FOREIGN KEY ("message_id") REFERENCES "chat_messages"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD CONSTRAINT "fk_search_documents_comment_id" FOREIGN KEY ("comment_id") REFERENCES "task_comments"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "search_state" ADD CONSTRAINT "fk_search_state_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "search_state" DROP CONSTRAINT "fk_search_state_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "search_documents" DROP CONSTRAINT "fk_search_documents_comment_id"`);
        await queryRunner.query(`ALTER TABLE "search_documents" DROP CONSTRAINT "fk_search_documents_message_id"`);
        await queryRunner.query(`ALTER TABLE "search_documents" DROP CONSTRAINT "fk_search_documents_chat_id"`);
        await queryRunner.query(`ALTER TABLE "search_documents" DROP CONSTRAINT "fk_search_documents_workspace_id"`);
        await queryRunner.query(`DROP TABLE "search_state"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_documents_comment_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_documents_message_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_documents_chat_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_documents_task_id_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_documents_node_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_documents_kind_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_documents_tsv"`);
        await queryRunner.query(`DROP TABLE "search_documents"`);
    }

}
