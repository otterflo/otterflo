import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Pin, archive and delete for chats (contracts/product-api.md, "Pin, archive and delete").
 * - `chat_marks`: each person's own pin or archive of a chat they read. Each row hangs on the
 *   person's membership of the chat's workspace, as `chat_members` does.
 * - `chats.deleted_at`, `deleted_by`: a chat deleted for everyone. The row stays, with its messages
 *   and runs, because its runs' spend still counts; every read leaves it out.
 */
export class ChatPinArchiveDelete1796396260237 implements MigrationInterface {
    name = 'ChatPinArchiveDelete1796396260237'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "chat_marks" ("chat_id" uuid NOT NULL, "user_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "pinned_at" TIMESTAMP WITH TIME ZONE, "archived_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "pk_chat_marks_chat_id_user_id" PRIMARY KEY ("chat_id", "user_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_chat_marks_user_id_workspace_id" ON "chat_marks"  ("user_id", "workspace_id") `);
        await queryRunner.query(`ALTER TABLE "chats" ADD "deleted_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "chats" ADD "deleted_by" uuid`);
        await queryRunner.query(`ALTER TABLE "chats" ADD CONSTRAINT "fk_chats_deleted_by" FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_marks" ADD CONSTRAINT "fk_chat_marks_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_marks" ADD CONSTRAINT "fk_chat_marks_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Dropping `deleted_at` would bring every deleted chat back, for everyone it was shared with.
        const deleted: Array<{ count: number }> = await queryRunner.query(`SELECT count(*)::int AS "count" FROM "chats" WHERE "deleted_at" IS NOT NULL`);
        if ((deleted[0]?.count ?? 0) > 0) {
            throw new Error(`${deleted[0]!.count} chats were deleted: reverting this migration would bring them back. Remove them first (DELETE FROM "chats" WHERE "deleted_at" IS NOT NULL also removes their runs and spend).`);
        }
        await queryRunner.query(`ALTER TABLE "chat_marks" DROP CONSTRAINT "fk_chat_marks_user_id_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "chat_marks" DROP CONSTRAINT "fk_chat_marks_chat_id"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP CONSTRAINT "fk_chats_deleted_by"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP COLUMN "deleted_by"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP COLUMN "deleted_at"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_marks_user_id_workspace_id"`);
        await queryRunner.query(`DROP TABLE "chat_marks"`);
    }

}
