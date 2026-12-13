import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Good answer and Bad answer on agents' answers in chats (contracts/product-api.md, "Rating an
 * answer"): `chat_message_ratings`, one row per person per message, `up` or `down`. Each row hangs
 * on the person's membership of the chat's workspace, as `chat_marks` does, and goes with its
 * message and its chat.
 */
export class ChatMessageRatings1796610500000 implements MigrationInterface {
    name = 'ChatMessageRatings1796610500000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "chat_message_ratings" ("message_id" uuid NOT NULL, "user_id" uuid NOT NULL, "chat_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "value" text NOT NULL, "rated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_chat_message_ratings_value_in_up_down" CHECK ("value" IN ('up', 'down')), CONSTRAINT "pk_chat_message_ratings_message_id_user_id" PRIMARY KEY ("message_id", "user_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_chat_message_ratings_chat_id" ON "chat_message_ratings" ("chat_id") `);
        await queryRunner.query(`ALTER TABLE "chat_message_ratings" ADD CONSTRAINT "fk_chat_message_ratings_message_id" FOREIGN KEY ("message_id") REFERENCES "chat_messages"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_message_ratings" ADD CONSTRAINT "fk_chat_message_ratings_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_message_ratings" ADD CONSTRAINT "fk_chat_message_ratings_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_message_ratings" DROP CONSTRAINT "fk_chat_message_ratings_user_id_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "chat_message_ratings" DROP CONSTRAINT "fk_chat_message_ratings_chat_id"`);
        await queryRunner.query(`ALTER TABLE "chat_message_ratings" DROP CONSTRAINT "fk_chat_message_ratings_message_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_message_ratings_chat_id"`);
        await queryRunner.query(`DROP TABLE "chat_message_ratings"`);
    }
}
