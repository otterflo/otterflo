import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * App accounts in shared chats (contracts/chat-sharing.md, "Plugins"):
 * - `run_roots.plugins`: the accounts a chat run's call picked (`plugin.used`, a step named
 *   `plugin`), a write card's own account, or a plugin tool's step's account;
 * - `chat_messages.plugin_uses`: the accounts an agent's run had used before the message. Messages
 *   from before plugins had none to use, so `{}`.
 */
export class PluginUsesInSharedChats1795414300200 implements MigrationInterface {
    name = 'PluginUsesInSharedChats1795414300200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_roots" ADD "plugins" uuid array NOT NULL DEFAULT '{}'`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "plugin_uses" uuid array NOT NULL DEFAULT '{}'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "plugin_uses"`);
        await queryRunner.query(`ALTER TABLE "run_roots" DROP COLUMN "plugins"`);
    }

}
