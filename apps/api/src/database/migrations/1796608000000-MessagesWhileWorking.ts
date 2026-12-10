import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Messages sent while an agent works (contracts/agent-runs.md, "Messages while a run works"):
 * `chat_messages.delivery` (`steer` or `follow_up`) and `delivery_state` (`queued`, `delivered`
 * or `removed`), null on every other message, and an index of the queued ones per chat.
 */
export class MessagesWhileWorking1796608000000 implements MigrationInterface {
    name = 'MessagesWhileWorking1796608000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "delivery" text`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "delivery_state" text`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD CONSTRAINT "chk_chat_messages_delivery_in_steer_follow_up" CHECK ("delivery" IS NULL OR "delivery" IN ('steer', 'follow_up'))`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD CONSTRAINT "chk_chat_messages_delivery_state_in_queued_delivered_removed" CHECK ("delivery_state" IS NULL OR "delivery_state" IN ('queued', 'delivered', 'removed'))`);
        await queryRunner.query(`CREATE INDEX "idx_chat_messages_queued" ON "chat_messages" ("chat_id", "created_at") WHERE "delivery_state" = 'queued'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_chat_messages_queued"`);
        await queryRunner.query(`DELETE FROM "chat_messages" WHERE "delivery_state" = 'removed'`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP CONSTRAINT "chk_chat_messages_delivery_state_in_queued_delivered_removed"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP CONSTRAINT "chk_chat_messages_delivery_in_steer_follow_up"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "delivery_state"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "delivery"`);
    }
}
