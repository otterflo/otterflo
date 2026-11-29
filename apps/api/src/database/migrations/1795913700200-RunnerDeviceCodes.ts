import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A runner's sign-in code (contracts/run-locations.md, "Signing the runner in: a code", stream 2):
 * `runner_device_codes`, both codes kept as their SHA-256 only, what asked, the answer, and the
 * runner made when the runner fetched its token.
 */
export class RunnerDeviceCodes1795913700200 implements MigrationInterface {
    name = 'RunnerDeviceCodes1795913700200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "runner_device_codes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "device_code_hash" text NOT NULL, "user_code_hash" text NOT NULL, "name" text NOT NULL, "os" text NOT NULL, "arch" text NOT NULL, "version" text NOT NULL, "asked_from" text, "asked_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "status" text NOT NULL DEFAULT 'pending', "interval_seconds" integer NOT NULL DEFAULT 5, "last_polled_at" TIMESTAMP WITH TIME ZONE, "answered_by" uuid, "answered_at" TIMESTAMP WITH TIME ZONE, "workspace_id" uuid, "kind" text, "runner_name" text, "runner_id" uuid, CONSTRAINT "uq_runner_device_codes_device_code_hash" UNIQUE ("device_code_hash"), CONSTRAINT "uq_runner_device_codes_user_code_hash" UNIQUE ("user_code_hash"), CONSTRAINT "chk_runner_device_codes_status" CHECK ("status" IN ('pending', 'approved', 'denied', 'used')), CONSTRAINT "chk_runner_device_codes_kind" CHECK ("kind" IS NULL OR "kind" IN ('server', 'workspace')), CONSTRAINT "pk_runner_device_codes_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_runner_device_codes_expires_at" ON "runner_device_codes" ("expires_at") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_runner_device_codes_expires_at"`);
        await queryRunner.query(`DROP TABLE "runner_device_codes"`);
    }

}
