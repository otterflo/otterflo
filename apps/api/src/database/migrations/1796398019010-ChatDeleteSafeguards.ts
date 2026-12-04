import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Safeguards for deleted chats (contracts/product-api.md, "Pin, archive and delete"):
 * - `chats.files_archived_at`: when a deleted chat's files root was archived in storage; the
 *   deleted-chats sweep tries again while it is null.
 * - A chat mark is pinned or archived, never both.
 */
export class ChatDeleteSafeguards1796398019010 implements MigrationInterface {
    name = 'ChatDeleteSafeguards1796398019010'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chats" ADD "files_archived_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "chat_marks" ADD CONSTRAINT "chk_chat_marks_pinned_or_archived" CHECK ("pinned_at" IS NULL OR "archived_at" IS NULL)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_marks" DROP CONSTRAINT "chk_chat_marks_pinned_or_archived"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP COLUMN "files_archived_at"`);
    }

}
