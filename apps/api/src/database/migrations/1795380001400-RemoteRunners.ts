import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Remote runners (contracts/remote-runners.md): `runners`, one per runner token (kept as its
 * SHA-256), and `runner_leases`, one per run a remote runner claimed. Runs and sources gain
 * `runner_id`: the runner a run was sent to, or that serves a source. A source served by a runner
 * keeps no connection, so `sources.connection` may be null.
 */
export class RemoteRunners1795380001400 implements MigrationInterface {
    name = 'RemoteRunners1795380001400'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "runners" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "name" text NOT NULL, "token_hash" text NOT NULL, "token_start" text NOT NULL, "last_seen_at" TIMESTAMP WITH TIME ZONE, "version" text, "serves" jsonb NOT NULL DEFAULT '{}', "revoked_at" TIMESTAMP WITH TIME ZONE, "revoked_by" uuid, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_runners_token_hash" UNIQUE ("token_hash"), CONSTRAINT "pk_runners_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_runners_workspace_id" ON "runners" ("workspace_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_runners_workspace_id_lower_name" ON "runners" ("workspace_id", lower("name")) WHERE "revoked_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "runners" ADD CONSTRAINT "fk_runners_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "runners" ADD CONSTRAINT "fk_runners_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "runner_leases" ("run_id" uuid NOT NULL, "runner_id" uuid NOT NULL, "token_hash" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_runner_leases_token_hash" UNIQUE ("token_hash"), CONSTRAINT "pk_runner_leases_run_id" PRIMARY KEY ("run_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_runner_leases_runner_id" ON "runner_leases" ("runner_id") `);
        await queryRunner.query(`ALTER TABLE "runner_leases" ADD CONSTRAINT "fk_runner_leases_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "runner_leases" ADD CONSTRAINT "fk_runner_leases_runner_id" FOREIGN KEY ("runner_id") REFERENCES "runners"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "runs" ADD "runner_id" uuid`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "fk_runs_runner_id" FOREIGN KEY ("runner_id") REFERENCES "runners"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`CREATE INDEX "idx_runs_runner_id_status" ON "runs" ("runner_id", "status") WHERE "runner_id" IS NOT NULL`);

        await queryRunner.query(`ALTER TABLE "sources" ADD "runner_id" uuid`);
        await queryRunner.query(`ALTER TABLE "sources" ALTER COLUMN "connection" DROP NOT NULL`);
        await queryRunner.query(`ALTER TABLE "sources" ADD CONSTRAINT "fk_sources_runner_id" FOREIGN KEY ("runner_id") REFERENCES "runners"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "sources" DROP CONSTRAINT "fk_sources_runner_id"`);
        // Sources a runner served have no connection to go back to.
        await queryRunner.query(`DELETE FROM "sources" WHERE "connection" IS NULL`);
        await queryRunner.query(`ALTER TABLE "sources" ALTER COLUMN "connection" SET NOT NULL`);
        await queryRunner.query(`ALTER TABLE "sources" DROP COLUMN "runner_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_runner_id_status"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "fk_runs_runner_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "runner_id"`);
        await queryRunner.query(`ALTER TABLE "runner_leases" DROP CONSTRAINT "fk_runner_leases_runner_id"`);
        await queryRunner.query(`ALTER TABLE "runner_leases" DROP CONSTRAINT "fk_runner_leases_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runner_leases_runner_id"`);
        await queryRunner.query(`DROP TABLE "runner_leases"`);
        await queryRunner.query(`ALTER TABLE "runners" DROP CONSTRAINT "fk_runners_created_by"`);
        await queryRunner.query(`ALTER TABLE "runners" DROP CONSTRAINT "fk_runners_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_runners_workspace_id_lower_name"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runners_workspace_id"`);
        await queryRunner.query(`DROP TABLE "runners"`);
    }

}
