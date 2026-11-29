import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Otterflo's sandbox time (contracts/run-locations.md, "Otterflo's sandboxes", stream 10): the
 * usage records hosted Otterflo's runners send, one per sandbox, minute and meter (unique by meter
 * and `ref`), and what billing last said about each payer's time (`usage.limit` for `sandboxes`).
 */
export class SandboxTime1795913700300 implements MigrationInterface {
    name = 'SandboxTime1795913700300'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "sandbox_usage_records" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "service" text NOT NULL DEFAULT 'sandboxes', "meter" text NOT NULL, "quantity" numeric NOT NULL, "unit" text NOT NULL, "dimensions" jsonb NOT NULL DEFAULT '{}', "run_id" uuid, "at" TIMESTAMP WITH TIME ZONE NOT NULL, "ref" text NOT NULL, "sent_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_sandbox_usage_records_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_sandbox_usage_records_meter_ref" ON "sandbox_usage_records" ("meter", "ref") `);
        await queryRunner.query(`CREATE INDEX "idx_sandbox_usage_records_workspace_id_at" ON "sandbox_usage_records" ("workspace_id", "at") `);
        await queryRunner.query(`CREATE INDEX "idx_sandbox_usage_records_run_id" ON "sandbox_usage_records" ("run_id") `);
        await queryRunner.query(`CREATE TABLE "sandbox_time_limits" ("scope" text NOT NULL, "state" text NOT NULL, "overage" boolean NOT NULL DEFAULT false, "cap_reached" boolean NOT NULL DEFAULT false, "included_seconds" numeric, "resets_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_sandbox_time_limits_state" CHECK ("state" IN ('warning', 'reached')), CONSTRAINT "pk_sandbox_time_limits_scope" PRIMARY KEY ("scope"))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "sandbox_time_limits"`);
        await queryRunner.query(`DROP INDEX "public"."idx_sandbox_usage_records_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_sandbox_usage_records_workspace_id_at"`);
        await queryRunner.query(`DROP INDEX "public"."uq_sandbox_usage_records_meter_ref"`);
        await queryRunner.query(`DROP TABLE "sandbox_usage_records"`);
    }

}
