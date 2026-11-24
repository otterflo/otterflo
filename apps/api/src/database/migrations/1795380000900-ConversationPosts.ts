import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Posts and the session (contracts/agent-runs.md, "Posts and the session"):
 * - `agent_settings.agent_posts`: the workspace's switch, off by default.
 * - `runs.posts`: the run was created while it was on, so it talks to people with post_message;
 *   `runs.post_count`: how many times it posted, for the cap of 20 a run.
 * - `chat_messages.source` (`post` or `final_answer`; null for people's messages and for agents'
 *   messages saved the old way) and `chat_messages.model`, the run's model, for posts.
 * Existing rows keep the old way: nothing is rewritten.
 */
export class ConversationPosts1795380000900 implements MigrationInterface {
    name = 'ConversationPosts1795380000900'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD "agent_posts" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "posts" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "post_count" integer NOT NULL DEFAULT 0`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "source" text`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "model" jsonb`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD CONSTRAINT "chk_chat_messages_source_in_post_final_answer" CHECK ("source" IS NULL OR "source" IN ('post', 'final_answer'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP CONSTRAINT "chk_chat_messages_source_in_post_final_answer"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "model"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "source"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "post_count"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "posts"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP COLUMN "agent_posts"`);
    }

}
