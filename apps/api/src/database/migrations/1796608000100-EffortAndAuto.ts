import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Effort and Auto (contracts/model-routing.md): a run's effort (`medium` for every run so far) and
 * Auto's routing table; a chat's last effort; the workspace's default effort in its agent settings;
 * and a person's own default in their account settings. A routine keeps its effort in its `agent`
 * column (jsonb), and an Auto default model in the agent settings' `default_model` (jsonb): neither
 * needs a column.
 *
 * First written as 1796608000000, which another unshipped migration took; it moved to
 * 1796608000100 before it shipped. A database that ran it under the old name (a localhost try)
 * runs it again harmlessly: every step checks first.
 */
export class EffortAndAuto1796608000100 implements MigrationInterface {
    name = 'EffortAndAuto1796608000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "effort" text NOT NULL DEFAULT 'medium'`);
        await queryRunner.query(`ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "routing" jsonb`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT IF EXISTS "chk_runs_effort_in_low_medium_high_xhigh_max_ultra"`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_runs_effort_in_low_medium_high_xhigh_max_ultra" CHECK ("effort" IN ('low', 'medium', 'high', 'xhigh', 'max', 'ultra'))`);
        await queryRunner.query(`ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "effort" text`);
        await queryRunner.query(`ALTER TABLE "chats" DROP CONSTRAINT IF EXISTS "chk_c_effor_is_null_or_effor_in_low_mediu_high_xhigh_max_ultra"`);
        await queryRunner.query(`ALTER TABLE "chats" ADD CONSTRAINT "chk_c_effor_is_null_or_effor_in_low_mediu_high_xhigh_max_ultra" CHECK ("effort" IS NULL OR "effort" IN ('low', 'medium', 'high', 'xhigh', 'max', 'ultra'))`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD COLUMN IF NOT EXISTS "default_effort" text`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP CONSTRAINT IF EXISTS "chk_a_s_def_eff_is_nul_or_def_eff_in_low_med_hig_xhi_max_ult"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD CONSTRAINT "chk_a_s_def_eff_is_nul_or_def_eff_in_low_med_hig_xhi_max_ult" CHECK ("default_effort" IS NULL OR "default_effort" IN ('low', 'medium', 'high', 'xhigh', 'max', 'ultra'))`);
        await queryRunner.query(`ALTER TABLE "user_settings" ADD COLUMN IF NOT EXISTS "default_effort" text`);
        await queryRunner.query(`ALTER TABLE "user_settings" DROP CONSTRAINT IF EXISTS "chk_u_s_def_eff_is_nul_or_def_eff_in_low_med_hig_xhi_max_ult"`);
        await queryRunner.query(`ALTER TABLE "user_settings" ADD CONSTRAINT "chk_u_s_def_eff_is_nul_or_def_eff_in_low_med_hig_xhi_max_ult" CHECK ("default_effort" IS NULL OR "default_effort" IN ('low', 'medium', 'high', 'xhigh', 'max', 'ultra'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // A routine on Auto goes to its workspace's default model (else the built-in fallback), and a
        // default model of Auto back to none: the workspace's first model, as before.
        await queryRunner.query(`UPDATE "routines" r SET "agent" = jsonb_set(r."agent", '{model}', COALESCE(
              (SELECT s."default_model" FROM "agent_settings" s WHERE s."workspace_id" = r."workspace_id" AND s."default_model" <> '{"id": "auto", "provider": "auto"}'::jsonb),
              '{"id": "claude-sonnet-5-5", "provider": "anthropic"}'::jsonb))
            WHERE r."agent" -> 'model' = '{"id": "auto", "provider": "auto"}'::jsonb`);
        await queryRunner.query(`UPDATE "routines" SET "agent" = "agent" - 'effort' WHERE "agent" ? 'effort'`);
        await queryRunner.query(`UPDATE "agent_settings" SET "default_model" = NULL WHERE "default_model" = '{"id": "auto", "provider": "auto"}'::jsonb`);
        await queryRunner.query(`ALTER TABLE "user_settings" DROP CONSTRAINT "chk_u_s_def_eff_is_nul_or_def_eff_in_low_med_hig_xhi_max_ult"`);
        await queryRunner.query(`ALTER TABLE "user_settings" DROP COLUMN "default_effort"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP CONSTRAINT "chk_a_s_def_eff_is_nul_or_def_eff_in_low_med_hig_xhi_max_ult"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP COLUMN "default_effort"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP CONSTRAINT "chk_c_effor_is_null_or_effor_in_low_mediu_high_xhigh_max_ultra"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP COLUMN "effort"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "chk_runs_effort_in_low_medium_high_xhigh_max_ultra"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "routing"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "effort"`);
    }

}
