import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A run's permission mode (contracts/agent-runs.md, "Ask"): `runs.permission_mode`, `ask` for a run
 * where every tool that changes something asks, null otherwise. A chat's focus
 * (contracts/product-api.md, "A chat's focus"): `chats.focus_id`, the node of the team folder or
 * project folder the chat works within, null for the whole workspace.
 */
export class AskModeAndChatFocus1796610400000 implements MigrationInterface {
    name = 'AskModeAndChatFocus1796610400000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" ADD "permission_mode" text`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_runs_permission_mode_in_ask" CHECK ("permission_mode" IN ('ask'))`);
        await queryRunner.query(`ALTER TABLE "chats" ADD "focus_id" uuid`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chats" DROP COLUMN "focus_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "chk_runs_permission_mode_in_ask"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "permission_mode"`);
    }
}
