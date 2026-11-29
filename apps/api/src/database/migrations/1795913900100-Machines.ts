import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * People's cloud machines (contracts/agent-runs.md, "A person's cloud machine"): `machines`, one
 * per person and workspace that isn't gone. The E2B sandbox's id and tokens stay with the runner.
 */
export class Machines1795913900100 implements MigrationInterface {
    name = 'Machines1795913900100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "machines" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "state" text NOT NULL DEFAULT 'creating', "sign_in" text NOT NULL DEFAULT 'signed_out', "account" jsonb, "claude_code_version" text, "last_used_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "ended_at" TIMESTAMP WITH TIME ZONE, "end_reason" text, CONSTRAINT "chk_m_en_re_is_nu_or_en_re_in_fo_ex_sa_lo_ac_lo_tu_of" CHECK ("end_reason" IS NULL OR "end_reason" IN ('forgotten', 'expired', 'sandbox_lost', 'access_lost', 'turned_off')), CONSTRAINT "chk_machines_sign_in_in_signed_out_signed_in" CHECK ("sign_in" IN ('signed_out', 'signed_in')), CONSTRAINT "chk_machines_state_in_creating_ready_paused_resuming_gone" CHECK ("state" IN ('creating', 'ready', 'paused', 'resuming', 'gone')), CONSTRAINT "pk_machines_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_machines_user_id" ON "machines"  ("user_id") `);
        // One machine per person and workspace that isn't gone.
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_machines_person_live" ON "machines" ("workspace_id", "user_id") WHERE "state" <> 'gone'`);
        await queryRunner.query(`ALTER TABLE "machines" ADD CONSTRAINT "fk_machines_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "machines" ADD CONSTRAINT "fk_machines_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "machines" DROP CONSTRAINT "fk_machines_user_id"`);
        await queryRunner.query(`ALTER TABLE "machines" DROP CONSTRAINT "fk_machines_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_machines_person_live"`);
        await queryRunner.query(`DROP INDEX "public"."idx_machines_user_id"`);
        await queryRunner.query(`DROP TABLE "machines"`);
    }
}
