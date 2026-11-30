import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Suspended workspaces (contracts/product-api.md, "Suspended workspaces"): every suspension, who,
 * when and why, and its lift; and `suspended` as a session's end reason, a routine firing's skip
 * reason and a cloud machine's off reason.
 */
export class WorkspaceSuspensions1796048941450 implements MigrationInterface {
    name = 'WorkspaceSuspensions1796048941450'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "machines" DROP CONSTRAINT "chk_machi_off_reason_is_null_or_off_reason_in_server_workspace"`);
        await queryRunner.query(`ALTER TABLE "routine_firings" DROP CONSTRAINT "chk_r_f_re_is_nu_or_re_in_st_ru_da_li_bu_sp_pa_mi_lo_ac"`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" DROP CONSTRAINT "chk_a_s_e_r_i_n_o_e_r_i_s_f_e_d_a_l_f_c_s_l_m_g"`);
        await queryRunner.query(`CREATE TABLE "workspace_suspensions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "reason" text NOT NULL, "suspended_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "suspended_by" uuid, "suspended_by_name" text NOT NULL, "source" text NOT NULL, "lifted_at" TIMESTAMP WITH TIME ZONE, "lifted_by" uuid, "lifted_by_name" text, "lift_source" text, CONSTRAINT "chk_works_suspe_lift_source_is_null_or_lift_source_in_web_host" CHECK ("lift_source" IS NULL OR "lift_source" IN ('web', 'host')), CONSTRAINT "chk_workspace_suspensions_source_in_web_host" CHECK ("source" IN ('web', 'host')), CONSTRAINT "pk_workspace_suspensions_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_workspace_suspensions_live" ON "workspace_suspensions"  ("workspace_id") WHERE "lifted_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "machines" ADD CONSTRAINT "chk_m_off_reason_is_null_or_off_reason_in_server_worksp_suspen" CHECK ("off_reason" IS NULL OR "off_reason" IN ('server', 'workspace', 'suspended'))`);
        await queryRunner.query(`ALTER TABLE "routine_firings" ADD CONSTRAINT "chk_r_f_re_is_nu_or_re_in_st_ru_da_li_bu_sp_pa_mi_lo_ac_su" CHECK ("reason" IS NULL OR "reason" IN ('still_running', 'daily_limit', 'budget_spent', 'paused', 'missed', 'lost_access', 'suspended'))`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" ADD CONSTRAINT "chk_a_s_e_r_i_n_o_e_r_i_s_f_e_d_a_l_f_c_s_l_m_g_s" CHECK ("end_reason" IS NULL OR "end_reason" IN ('start_fresh', 'expired', 'deleted', 'access_lost', 'folder_changed', 'sandbox_lost', 'machine_gone', 'suspended'))`);
        await queryRunner.query(`ALTER TABLE "workspace_suspensions" ADD CONSTRAINT "fk_workspace_suspensions_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_suspensions" ADD CONSTRAINT "fk_workspace_suspensions_suspended_by" FOREIGN KEY ("suspended_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_suspensions" ADD CONSTRAINT "fk_workspace_suspensions_lifted_by" FOREIGN KEY ("lifted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "workspace_suspensions" DROP CONSTRAINT "fk_workspace_suspensions_lifted_by"`);
        await queryRunner.query(`ALTER TABLE "workspace_suspensions" DROP CONSTRAINT "fk_workspace_suspensions_suspended_by"`);
        await queryRunner.query(`ALTER TABLE "workspace_suspensions" DROP CONSTRAINT "fk_workspace_suspensions_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" DROP CONSTRAINT "chk_a_s_e_r_i_n_o_e_r_i_s_f_e_d_a_l_f_c_s_l_m_g_s"`);
        await queryRunner.query(`ALTER TABLE "routine_firings" DROP CONSTRAINT "chk_r_f_re_is_nu_or_re_in_st_ru_da_li_bu_sp_pa_mi_lo_ac_su"`);
        await queryRunner.query(`ALTER TABLE "machines" DROP CONSTRAINT "chk_m_off_reason_is_null_or_off_reason_in_server_worksp_suspen"`);
        await queryRunner.query(`DROP INDEX "public"."uq_workspace_suspensions_live"`);
        await queryRunner.query(`DROP TABLE "workspace_suspensions"`);
        // Rows that say `suspended` take the nearest older reason before the older checks come back.
        await queryRunner.query(`UPDATE "agent_sessions" SET "end_reason" = 'access_lost' WHERE "end_reason" = 'suspended'`);
        await queryRunner.query(`UPDATE "routine_firings" SET "reason" = 'paused' WHERE "reason" = 'suspended'`);
        await queryRunner.query(`UPDATE "machines" SET "off_reason" = 'server' WHERE "off_reason" = 'suspended'`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" ADD CONSTRAINT "chk_a_s_e_r_i_n_o_e_r_i_s_f_e_d_a_l_f_c_s_l_m_g" CHECK (((end_reason IS NULL) OR (end_reason = ANY (ARRAY['start_fresh'::text, 'expired'::text, 'deleted'::text, 'access_lost'::text, 'folder_changed'::text, 'sandbox_lost'::text, 'machine_gone'::text]))))`);
        await queryRunner.query(`ALTER TABLE "routine_firings" ADD CONSTRAINT "chk_r_f_re_is_nu_or_re_in_st_ru_da_li_bu_sp_pa_mi_lo_ac" CHECK (((reason IS NULL) OR (reason = ANY (ARRAY['still_running'::text, 'daily_limit'::text, 'budget_spent'::text, 'paused'::text, 'missed'::text, 'lost_access'::text]))))`);
        await queryRunner.query(`ALTER TABLE "machines" ADD CONSTRAINT "chk_machi_off_reason_is_null_or_off_reason_in_server_workspace" CHECK (((off_reason IS NULL) OR (off_reason = ANY (ARRAY['server'::text, 'workspace'::text]))))`);
    }

}
