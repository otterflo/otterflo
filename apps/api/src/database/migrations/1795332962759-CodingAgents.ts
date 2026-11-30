import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Coding agents in the worker, and the MCP server's own approvals:
 * - approvals the MCP server holds a tool call for (`source` 'mcp'), with when they expire,
 *   the new status 'expired', and when an allowed approval was used;
 * - the workspace's highest run mode (`agent_settings.max_run_mode`, null: Full access);
 * - files a run could not save because someone else saved them first (`runs.conflicts`).
 */
export class CodingAgents1795332962759 implements MigrationInterface {
    name = 'CodingAgents1795332962759'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "approvals" ADD "source" text NOT NULL DEFAULT 'worker'`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD "expires_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD "used_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "chk_approvals_status_in_pending_allowed_denied_canceled"`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "chk_approval_status_in_pending_allowed_denied_canceled_expired" CHECK ("status" IN ('pending', 'allowed', 'denied', 'canceled', 'expired'))`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "chk_approvals_source_in_worker_mcp" CHECK ("source" IN ('worker', 'mcp'))`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD "max_run_mode" text`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD CONSTRAINT "chk_a_s_ma_ru_mo_is_nu_or_ma_ru_mo_in_as_be_ch_ac_ed_fu_ac" CHECK ("max_run_mode" IS NULL OR "max_run_mode" IN ('ask_before_changes', 'accept_edits', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "conflicts" jsonb NOT NULL DEFAULT '[]'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "conflicts"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP CONSTRAINT "chk_a_s_ma_ru_mo_is_nu_or_ma_ru_mo_in_as_be_ch_ac_ed_fu_ac"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP COLUMN "max_run_mode"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "chk_approvals_source_in_worker_mcp"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "chk_approval_status_in_pending_allowed_denied_canceled_expired"`);
        await queryRunner.query(`UPDATE "approvals" SET "status" = 'canceled' WHERE "status" = 'expired'`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "chk_approvals_status_in_pending_allowed_denied_canceled" CHECK ("status" IN ('pending', 'allowed', 'denied', 'canceled'))`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP COLUMN "used_at"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP COLUMN "expires_at"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP COLUMN "source"`);
    }

}
