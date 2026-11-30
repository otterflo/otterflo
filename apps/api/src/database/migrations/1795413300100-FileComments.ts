import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Comments on files and designs (contracts/design.md, "Comments"): `file_comments`, one row per
 * comment. A root comment starts a thread and may be pinned (`anchor`); replies point at it with
 * `parent_id` and go when it goes. `chat_id` is the chat an agent mention started.
 */
export class FileComments1795413300100 implements MigrationInterface {
    name = 'FileComments1795413300100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "file_comments" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "node_id" uuid NOT NULL, "parent_id" uuid, "anchor" jsonb, "body" text NOT NULL, "mentions" jsonb NOT NULL DEFAULT '[]', "author_user_id" uuid, "author_name" text NOT NULL, "author_agent" jsonb, "resolved_at" TIMESTAMP WITH TIME ZONE, "resolved_by_user_id" uuid, "resolved_by_name" text, "chat_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "edited_at" TIMESTAMP WITH TIME ZONE, "activity_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_file_comments_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_file_comments_created_at_parent_id" ON "file_comments"  ("parent_id", "created_at") `);
        await queryRunner.query(`CREATE INDEX "idx_file_comments_activity_at_node_id_workspace_id" ON "file_comments"  ("workspace_id", "node_id", "activity_at") `);
        await queryRunner.query(`ALTER TABLE "file_comments" ADD CONSTRAINT "fk_file_comments_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "file_comments" ADD CONSTRAINT "fk_file_comments_parent_id" FOREIGN KEY ("parent_id") REFERENCES "file_comments"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "file_comments" ADD CONSTRAINT "fk_file_comments_author_user_id" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "file_comments" ADD CONSTRAINT "fk_file_comments_resolved_by_user_id" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "file_comments" ADD CONSTRAINT "fk_file_comments_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "file_comments" DROP CONSTRAINT "fk_file_comments_chat_id"`);
        await queryRunner.query(`ALTER TABLE "file_comments" DROP CONSTRAINT "fk_file_comments_resolved_by_user_id"`);
        await queryRunner.query(`ALTER TABLE "file_comments" DROP CONSTRAINT "fk_file_comments_author_user_id"`);
        await queryRunner.query(`ALTER TABLE "file_comments" DROP CONSTRAINT "fk_file_comments_parent_id"`);
        await queryRunner.query(`ALTER TABLE "file_comments" DROP CONSTRAINT "fk_file_comments_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_file_comments_activity_at_node_id_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_file_comments_created_at_parent_id"`);
        await queryRunner.query(`DROP TABLE "file_comments"`);
    }

}
