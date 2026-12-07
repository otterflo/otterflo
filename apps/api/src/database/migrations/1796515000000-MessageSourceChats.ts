import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * `chat_messages.source_chats`: the chats an agent's message quoted, an answer opened as a chat
 * (contracts/search.md, "Open as chat"). A reader who can't read one of them gets the message hidden
 * (contracts/chat-sharing.md, "Hidden parts"), so sharing the new chat never shows another chat's
 * text to someone it wasn't shared with. Answers opened before this have none on record.
 */
export class MessageSourceChats1796515000000 implements MigrationInterface {
    name = 'MessageSourceChats1796515000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "source_chats" uuid array NOT NULL DEFAULT '{}'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "source_chats"`);
    }
}
