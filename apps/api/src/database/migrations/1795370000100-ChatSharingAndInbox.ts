import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Chat sharing and the Inbox's reviews (contracts/chat-sharing.md, contracts/product-api.md):
 * - `chat_members`: the people a chat is shared with, to view or reply. Each row hangs on the
 *   person's membership of the chat's workspace, so it goes when they leave the workspace;
 * - `run_roots`: the share roots each chat run step and approval card used, for hidden parts;
 * - `chat_messages.source_roots`: the share roots an agent's run had used before the message;
 * - `runs.file_changes`: what a run changed in each file, with lines added and removed;
 * - `runs.review_done_at`: when the run's person marked its review done in their Inbox.
 */
export class ChatSharingAndInbox1795370000100 implements MigrationInterface {
    name = 'ChatSharingAndInbox1795370000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "chat_members" ("chat_id" uuid NOT NULL, "user_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "access" text NOT NULL, "added_by" uuid, "added_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_chat_members_access_in_view_reply" CHECK ("access" IN ('view', 'reply')), CONSTRAINT "pk_chat_members_chat_id_user_id" PRIMARY KEY ("chat_id", "user_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_chat_members_user_id_workspace_id" ON "chat_members"  ("user_id", "workspace_id") `);
        await queryRunner.query(`CREATE TABLE "run_roots" ("run_id" uuid NOT NULL, "seq" integer NOT NULL, "kind" text NOT NULL, "ref" text NOT NULL, "roots" uuid array NOT NULL, CONSTRAINT "chk_run_roots_kind_in_step_approval" CHECK ("kind" IN ('step', 'approval')), CONSTRAINT "pk_run_roots_run_id_seq" PRIMARY KEY ("run_id", "seq"))`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "source_roots" uuid array`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "file_changes" jsonb`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "review_done_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "chat_members" ADD CONSTRAINT "fk_chat_members_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_members" ADD CONSTRAINT "fk_chat_members_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_members" ADD CONSTRAINT "fk_chat_members_added_by" FOREIGN KEY ("added_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "run_roots" ADD CONSTRAINT "fk_run_roots_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_roots" DROP CONSTRAINT "fk_run_roots_run_id"`);
        await queryRunner.query(`ALTER TABLE "chat_members" DROP CONSTRAINT "fk_chat_members_added_by"`);
        await queryRunner.query(`ALTER TABLE "chat_members" DROP CONSTRAINT "fk_chat_members_user_id_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "chat_members" DROP CONSTRAINT "fk_chat_members_chat_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "review_done_at"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "file_changes"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "source_roots"`);
        await queryRunner.query(`DROP TABLE "run_roots"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_members_user_id_workspace_id"`);
        await queryRunner.query(`DROP TABLE "chat_members"`);
    }

}
