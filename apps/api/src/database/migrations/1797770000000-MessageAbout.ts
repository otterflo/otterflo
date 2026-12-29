import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What a person's message is about (contracts/product-api.md, "What a message is about"): the file,
 * task, row or other thing they had in view or pointed at, with what tells who sees it. And whether
 * it was for the people in the chat, with no agent answering (contracts/product-api.md, "A message
 * for people only"). Both null for every message there is now, and for the ones that say neither.
 */
export class MessageAbout1797770000000 implements MigrationInterface {
    name = 'MessageAbout1797770000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "about" jsonb`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "for_people" boolean`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "for_people"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "about"`);
    }
}
