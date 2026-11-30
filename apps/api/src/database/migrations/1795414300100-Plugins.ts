import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Plugins (contracts/plugins.md): app accounts (through PrimaryAPI, or IMAP mailboxes on Otterflo's
 * own client) and who can use them, connect flows, each call agents made (actions), and a
 * workspace's PrimaryAPI key. Approvals gain a write card's `plugin`; runs' spend gains what their
 * plugin calls hold and spent, apart from model spend; routines can be paused because an account
 * they used was disconnected.
 */
export class Plugins1795414300100 implements MigrationInterface {
    name = 'Plugins1795414300100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "plugin_primaryapi_links" ("workspace_id" uuid NOT NULL, "key_sealed" text NOT NULL, "key_last4" text NOT NULL, "added_by" uuid, "added_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "webhook_secret_sealed" text, "webhook_endpoint_id" text, "hook_id" text NOT NULL, "status" text NOT NULL DEFAULT 'connected', "checked_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_plug_prim_link_status_in_connected_key_refused_unreachable" CHECK ("status" IN ('connected', 'key_refused', 'unreachable')), CONSTRAINT "pk_plugin_primaryapi_links_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_plugin_primaryapi_links_hook_id" ON "plugin_primaryapi_links" ("hook_id")`);
        await queryRunner.query(`ALTER TABLE "plugin_primaryapi_links" ADD CONSTRAINT "fk_plugin_primaryapi_links_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_primaryapi_links" ADD CONSTRAINT "fk_plugin_primaryapi_links_added_by" FOREIGN KEY ("added_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "plugin_accounts" ("id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "provider" text NOT NULL, "via" text NOT NULL, "owner_kind" text NOT NULL, "owner_user_id" uuid, "connected_app_id" text, "handle" text NOT NULL, "account_kind" text, "status" text NOT NULL DEFAULT 'connected', "status_message" text, "rules" jsonb NOT NULL DEFAULT '{}', "mail" jsonb, "password_sealed" text, "smtp_password_sealed" text, "created_by" uuid, "updated_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "connected_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "last_used_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_plugin_accounts_via_in_primaryapi_direct" CHECK ("via" IN ('primaryapi', 'direct')), CONSTRAINT "chk_p_a_o_k_w_a_o_u_i_i_n_o_o_k_p_a_o_u_i_i_n_n" CHECK (("owner_kind" = 'workspace' AND "owner_user_id" IS NULL) OR ("owner_kind" = 'person' AND "owner_user_id" IS NOT NULL)), CONSTRAINT "chk_plug_acco_status_in_connected_needs_reconnect_disconnected" CHECK ("status" IN ('connected', 'needs_reconnect', 'disconnected')), CONSTRAINT "pk_plugin_accounts_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_accounts_workspace_id" ON "plugin_accounts" ("workspace_id")`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_plugin_accounts_connected_app_id" ON "plugin_accounts" ("connected_app_id") WHERE "connected_app_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD CONSTRAINT "fk_plugin_accounts_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD CONSTRAINT "fk_plugin_accounts_owner_user_id" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD CONSTRAINT "fk_plugin_accounts_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD CONSTRAINT "fk_plugin_accounts_updated_by" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "plugin_account_access" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "account_id" uuid NOT NULL, "team_id" uuid NOT NULL, "subpath" text, CONSTRAINT "pk_plugin_account_access_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_plugin_account_access_entry" ON "plugin_account_access" ("account_id", "team_id", (lower(COALESCE("subpath", ''))))`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_account_access_team_id" ON "plugin_account_access" ("team_id")`);
        await queryRunner.query(`ALTER TABLE "plugin_account_access" ADD CONSTRAINT "fk_plugin_account_access_account_id" FOREIGN KEY ("account_id") REFERENCES "plugin_accounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_account_access" ADD CONSTRAINT "fk_plugin_account_access_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "plugin_connect_flows" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "provider" text NOT NULL, "owner_kind" text NOT NULL, "account_id" uuid NOT NULL, "reconnect" boolean NOT NULL DEFAULT false, "used_by" jsonb NOT NULL DEFAULT '[]', "invite_id" text, "continue_url_sealed" text, "state_hash" text NOT NULL, "status" text NOT NULL DEFAULT 'pending', "error_code" text, "error_message" text, "result_account_id" uuid, "refreshed" boolean NOT NULL DEFAULT false, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_p_c_f_status_in_pending_connected_failed_canceled_expired" CHECK ("status" IN ('pending', 'connected', 'failed', 'canceled', 'expired')), CONSTRAINT "pk_plugin_connect_flows_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_plugin_connect_flows_state_hash" ON "plugin_connect_flows" ("state_hash")`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_connect_flows_invite_id" ON "plugin_connect_flows" ("invite_id")`);
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" ADD CONSTRAINT "fk_plugin_connect_flows_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" ADD CONSTRAINT "fk_plugin_connect_flows_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "plugin_calls" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "account_id" uuid, "account_handle" text NOT NULL, "provider" text NOT NULL, "run_id" uuid, "routine_id" uuid, "task_id" text, "chat_id" uuid, "user_id" uuid NOT NULL, "agent" jsonb NOT NULL, "api" text NOT NULL, "ability" text NOT NULL, "writes" boolean NOT NULL, "items" integer NOT NULL DEFAULT 1, "summary" text NOT NULL, "outcome" text NOT NULL, "approval_id" uuid, "decided_by" uuid, "credits" integer NOT NULL DEFAULT 0, "cost_cents" numeric(16,4) NOT NULL DEFAULT 0, "request_ids" text[] NOT NULL DEFAULT '{}', "error_code" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_p_c_outco_in_runni_ran_allow_waiti_denie_expir_faile_cance" CHECK ("outcome" IN ('running', 'ran', 'allowed', 'waiting', 'denied', 'expired', 'failed', 'canceled')), CONSTRAINT "pk_plugin_calls_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_calls_account_id_created_at" ON "plugin_calls" ("account_id", "created_at" DESC)`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_calls_workspace_id_created_at" ON "plugin_calls" ("workspace_id", "created_at")`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_calls_approval_id" ON "plugin_calls" ("approval_id") WHERE "approval_id" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_calls_routine_id" ON "plugin_calls" ("routine_id", "created_at") WHERE "routine_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "plugin_calls" ADD CONSTRAINT "fk_plugin_calls_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_calls" ADD CONSTRAINT "fk_plugin_calls_account_id" FOREIGN KEY ("account_id") REFERENCES "plugin_accounts"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "approvals" ADD "plugin" jsonb`);
        await queryRunner.query(`ALTER TABLE "run_spend" ADD "plugin_held_cents" numeric(16,4) NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "run_spend" ADD "plugin_spent_cents" numeric(16,4) NOT NULL DEFAULT '0'`);

        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT "chk_r_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov"`);
        await queryRunner.query(`ALTER TABLE "routines" ADD CONSTRAINT "chk_r_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov_pl_di" CHECK ("paused_reason" IS NULL OR "paused_reason" IN ('manual', 'failures', 'owner_left', 'lost_access', 'taken_over', 'plugin_disconnected'))`);
        await queryRunner.query(`ALTER TABLE "routine_notices" DROP CONSTRAINT "chk_r_n_reaso_in_manua_failu_owner_left_lost_acces_taken_over"`);
        await queryRunner.query(`ALTER TABLE "routine_notices" ADD CONSTRAINT "chk_r_n_rea_in_man_fai_own_lef_los_acc_tak_ove_plu_dis" CHECK ("reason" IN ('manual', 'failures', 'owner_left', 'lost_access', 'taken_over', 'plugin_disconnected'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM "routine_notices" WHERE "reason" = 'plugin_disconnected'`);
        await queryRunner.query(`ALTER TABLE "routine_notices" DROP CONSTRAINT "chk_r_n_rea_in_man_fai_own_lef_los_acc_tak_ove_plu_dis"`);
        await queryRunner.query(`ALTER TABLE "routine_notices" ADD CONSTRAINT "chk_r_n_reaso_in_manua_failu_owner_left_lost_acces_taken_over" CHECK ("reason" IN ('manual', 'failures', 'owner_left', 'lost_access', 'taken_over'))`);
        await queryRunner.query(`UPDATE "routines" SET "paused_reason" = 'manual' WHERE "paused_reason" = 'plugin_disconnected'`);
        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT "chk_r_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov_pl_di"`);
        await queryRunner.query(`ALTER TABLE "routines" ADD CONSTRAINT "chk_r_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov" CHECK ("paused_reason" IS NULL OR "paused_reason" IN ('manual', 'failures', 'owner_left', 'lost_access', 'taken_over'))`);
        await queryRunner.query(`ALTER TABLE "run_spend" DROP COLUMN "plugin_spent_cents"`);
        await queryRunner.query(`ALTER TABLE "run_spend" DROP COLUMN "plugin_held_cents"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP COLUMN "plugin"`);
        await queryRunner.query(`DROP TABLE "plugin_calls"`);
        await queryRunner.query(`DROP TABLE "plugin_connect_flows"`);
        await queryRunner.query(`DROP TABLE "plugin_account_access"`);
        await queryRunner.query(`DROP TABLE "plugin_accounts"`);
        await queryRunner.query(`DROP TABLE "plugin_primaryapi_links"`);
    }

}
