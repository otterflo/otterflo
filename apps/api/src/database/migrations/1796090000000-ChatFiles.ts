import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Chat files (contracts/product-api.md, "Pasting and dropping files into a message"): the private
 * share root that holds a chat's pasted and dropped files, made with its first one.
 */
export class ChatFiles1796090000000 implements MigrationInterface {
    name = 'ChatFiles1796090000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chats" ADD "files_root_id" uuid`);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_chats_files_root_id" ON "chats" ("files_root_id") WHERE "files_root_id" IS NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."IDX_chats_files_root_id"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP COLUMN "files_root_id"`);
    }
}
