import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A session on a person's cloud machine ends `machine_gone` when the machine goes
 * (contracts/agent-runs.md, "Signing out and forgetting").
 */
export class SessionMachineGone1795913900300 implements MigrationInterface {
    name = 'SessionMachineGone1795913900300'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "agent_sessions" DROP CONSTRAINT "chk_a_s_en_re_is_nu_or_en_re_in_st_fr_ex_de_ac_lo_fo_ch_sa_lo"`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" ADD CONSTRAINT "chk_a_s_e_r_i_n_o_e_r_i_s_f_e_d_a_l_f_c_s_l_m_g" CHECK ("end_reason" IS NULL OR "end_reason" IN ('start_fresh', 'expired', 'deleted', 'access_lost', 'folder_changed', 'sandbox_lost', 'machine_gone'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`UPDATE "agent_sessions" SET "end_reason" = 'sandbox_lost' WHERE "end_reason" = 'machine_gone'`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" DROP CONSTRAINT "chk_a_s_e_r_i_n_o_e_r_i_s_f_e_d_a_l_f_c_s_l_m_g"`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" ADD CONSTRAINT "chk_a_s_en_re_is_nu_or_en_re_in_st_fr_ex_de_ac_lo_fo_ch_sa_lo" CHECK ("end_reason" IS NULL OR "end_reason" IN ('start_fresh', 'expired', 'deleted', 'access_lost', 'folder_changed', 'sandbox_lost'))`);
    }
}
