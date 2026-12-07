import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The Plugins activity (contracts/plugins.md, "The Plugins activity"):
 * - `plugin_asks`: runs that needed a provider they had no account for ("Agents asked for"), one
 *   per run and provider;
 * - `plugin_requests` and `plugin_request_dones`: members asking the owners and admins to connect a
 *   provider ("Asking an admin"), and who marked each done;
 * - `plugin_calls.outcome` takes `refused`: a call an Off rule refused;
 * - `run_source_calls` gets an index by database, for a database's runs in Lately.
 */
export class PluginsHome1796502000000 implements MigrationInterface {
    name = 'PluginsHome1796502000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "plugin_asks" ("run_id" uuid NOT NULL, "provider" text NOT NULL, "workspace_id" uuid NOT NULL, "times" integer NOT NULL DEFAULT 1, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "last_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_plugin_asks_provider_run_id" PRIMARY KEY ("run_id", "provider"))`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_asks_workspace_id_last_at" ON "plugin_asks" ("workspace_id", "last_at") `);
        await queryRunner.query(`ALTER TABLE "plugin_asks" ADD CONSTRAINT "fk_plugin_asks_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_asks" ADD CONSTRAINT "fk_plugin_asks_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "plugin_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "provider" text NOT NULL, "requested_by" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_plugin_requests_workspace_id_provider_requested_by" UNIQUE ("workspace_id", "provider", "requested_by"), CONSTRAINT "pk_plugin_requests_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_requests_workspace_id_created_at" ON "plugin_requests" ("workspace_id", "created_at") `);
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD CONSTRAINT "fk_plugin_requests_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD CONSTRAINT "fk_plugin_requests_requested_by" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`CREATE TABLE "plugin_request_dones" ("request_id" uuid NOT NULL, "user_id" uuid NOT NULL, "done_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_plugin_request_dones_request_id_user_id" PRIMARY KEY ("request_id", "user_id"))`);
        await queryRunner.query(`ALTER TABLE "plugin_request_dones" ADD CONSTRAINT "fk_plugin_request_dones_request_id" FOREIGN KEY ("request_id") REFERENCES "plugin_requests"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_request_dones" ADD CONSTRAINT "fk_plugin_request_dones_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "plugin_calls" DROP CONSTRAINT "chk_p_c_outco_in_runni_ran_allow_waiti_denie_expir_faile_cance"`);
        await queryRunner.query(`ALTER TABLE "plugin_calls" ADD CONSTRAINT "chk_p_c_outc_in_runn_ran_allo_wait_deni_expi_fail_canc_refu" CHECK ("outcome" IN ('running', 'ran', 'allowed', 'waiting', 'denied', 'expired', 'failed', 'canceled', 'refused'))`);

        await queryRunner.query(`CREATE INDEX "idx_run_source_calls_source_id_created_at" ON "run_source_calls" ("source_id", "created_at") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_run_source_calls_source_id_created_at"`);

        // Refused calls have no outcome before this migration: they go.
        await queryRunner.query(`DELETE FROM "plugin_calls" WHERE "outcome" = 'refused'`);
        await queryRunner.query(`ALTER TABLE "plugin_calls" DROP CONSTRAINT "chk_p_c_outc_in_runn_ran_allo_wait_deni_expi_fail_canc_refu"`);
        await queryRunner.query(`ALTER TABLE "plugin_calls" ADD CONSTRAINT "chk_p_c_outco_in_runni_ran_allow_waiti_denie_expir_faile_cance" CHECK ("outcome" IN ('running', 'ran', 'allowed', 'waiting', 'denied', 'expired', 'failed', 'canceled'))`);

        await queryRunner.query(`ALTER TABLE "plugin_request_dones" DROP CONSTRAINT "fk_plugin_request_dones_user_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_request_dones" DROP CONSTRAINT "fk_plugin_request_dones_request_id"`);
        await queryRunner.query(`DROP TABLE "plugin_request_dones"`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP CONSTRAINT "fk_plugin_requests_requested_by"`);
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP CONSTRAINT "fk_plugin_requests_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_plugin_requests_workspace_id_created_at"`);
        await queryRunner.query(`DROP TABLE "plugin_requests"`);

        await queryRunner.query(`ALTER TABLE "plugin_asks" DROP CONSTRAINT "fk_plugin_asks_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_asks" DROP CONSTRAINT "fk_plugin_asks_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_plugin_asks_workspace_id_last_at"`);
        await queryRunner.query(`DROP TABLE "plugin_asks"`);
    }

}
