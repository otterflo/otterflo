import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Automations (contracts/automations.md): `automations`, their firings, the open debounce window
 * of each (`automation_pending`), their `automation_paused` Inbox items and who marked them done,
 * and `runs.automation_id` / `runs.firing_id` (no foreign keys: the loop guard needs them after an
 * automation is deleted). Partial indexes: the scheduler's claim of active automations by their
 * next slot, firings left `starting`, and an automation's runs.
 */
export class Automations1795380000500 implements MigrationInterface {
    name = 'Automations1795380000500'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "automations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "name" text NOT NULL, "description" text NOT NULL DEFAULT '', "team_id" uuid NOT NULL, "project_id" uuid, "owner_id" uuid NOT NULL, "agent" jsonb NOT NULL, "mode" text NOT NULL DEFAULT 'ask_before_changes', "budget" jsonb NOT NULL DEFAULT '{"maxMinutes": null, "maxCostCents": null}', "instruction" text NOT NULL, "action" jsonb NOT NULL DEFAULT '{"kind": "chat"}', "triggers" jsonb NOT NULL, "max_runs_per_day" integer NOT NULL DEFAULT '24', "state" text NOT NULL DEFAULT 'active', "paused_reason" text, "paused_at" TIMESTAMP WITH TIME ZONE, "paused_by" uuid, "chat_id" uuid, "next_run_at" TIMESTAMP WITH TIME ZONE, "hook_id" text, "webhook_secret_sealed" text, "consecutive_failures" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_automations_max_runs_per_day_between_1_and_288" CHECK ("max_runs_per_day" BETWEEN 1 AND 288), CONSTRAINT "chk_automa_mode_in_ask_before_changes_accept_edits_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'full_access')), CONSTRAINT "chk_a_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov" CHECK ("paused_reason" IS NULL OR "paused_reason" IN ('manual', 'failures', 'owner_left', 'lost_access', 'taken_over')), CONSTRAINT "chk_automations_state_in_active_paused" CHECK ("state" IN ('active', 'paused')), CONSTRAINT "pk_automations_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_automations_team_id" ON "automations"  ("team_id") `);
        await queryRunner.query(`CREATE INDEX "idx_automations_owner_id" ON "automations"  ("owner_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "idx_automations_hook_id" ON "automations"  ("hook_id") `);
        await queryRunner.query(`CREATE INDEX "idx_automations_name_workspace_id" ON "automations"  ("workspace_id", "name") `);
        await queryRunner.query(`CREATE INDEX "idx_automations_next_run_at_active" ON "automations" ("next_run_at") WHERE "state" = 'active' AND "next_run_at" IS NOT NULL`);
        await queryRunner.query(`CREATE TABLE "automation_firings" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "automation_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "trigger_id" text, "trigger_kind" text NOT NULL, "scheduled_for" TIMESTAMP WITH TIME ZONE, "received_at" TIMESTAMP WITH TIME ZONE NOT NULL, "status" text NOT NULL DEFAULT 'starting', "reason" text, "error" text, "run_id" uuid, "run_status" text, "summary" text NOT NULL DEFAULT '', "changes" jsonb, "total" integer, "payload" jsonb, "by_user_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_automation_firings_automation_id_scheduled_for_trigger_id" UNIQUE ("automation_id", "trigger_id", "scheduled_for"), CONSTRAINT "chk_a_f_re_is_nu_or_re_in_st_ru_da_li_bu_sp_pa_mi_lo_ac" CHECK ("reason" IS NULL OR "reason" IN ('still_running', 'daily_limit', 'budget_spent', 'paused', 'missed', 'lost_access')), CONSTRAINT "chk_aut_fir_status_in_starting_started_skipped_failed_to_start" CHECK ("status" IN ('starting', 'started', 'skipped', 'failed_to_start')), CONSTRAINT "chk_autom_firin_trigger_kind_in_schedule_event_webhook_manual" CHECK ("trigger_kind" IN ('schedule', 'event', 'webhook', 'manual')), CONSTRAINT "pk_automation_firings_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_automation_firings_run_id" ON "automation_firings"  ("run_id") `);
        await queryRunner.query(`CREATE INDEX "idx_automation_firings_automation_id_created_at" ON "automation_firings"  ("automation_id", "created_at") `);
        await queryRunner.query(`CREATE INDEX "idx_automation_firings_created_at_starting" ON "automation_firings" ("created_at") WHERE "status" = 'starting'`);
        await queryRunner.query(`CREATE TABLE "automation_notices" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "automation_id" uuid NOT NULL, "recipient_id" uuid, "reason" text NOT NULL, "message" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_a_n_reaso_in_manua_failu_owner_left_lost_acces_taken_over" CHECK ("reason" IN ('manual', 'failures', 'owner_left', 'lost_access', 'taken_over')), CONSTRAINT "pk_automation_notices_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_automation_notices_automation_id" ON "automation_notices"  ("automation_id") `);
        await queryRunner.query(`CREATE INDEX "idx_automation_notices_created_at_workspace_id" ON "automation_notices"  ("workspace_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "automation_notice_done" ("notice_id" uuid NOT NULL, "user_id" uuid NOT NULL, "done_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_automation_notice_done_notice_id_user_id" PRIMARY KEY ("notice_id", "user_id"))`);
        await queryRunner.query(`CREATE TABLE "automation_pending" ("automation_id" uuid NOT NULL, "trigger_id" text NOT NULL, "opened_at" TIMESTAMP WITH TIME ZONE NOT NULL, "fire_at" TIMESTAMP WITH TIME ZONE NOT NULL, "changes" jsonb NOT NULL DEFAULT '[]', "total" integer NOT NULL DEFAULT '0', CONSTRAINT "pk_automation_pending_automation_id" PRIMARY KEY ("automation_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_automation_pending_fire_at" ON "automation_pending"  ("fire_at") `);
        await queryRunner.query(`ALTER TABLE "runs" ADD "automation_id" uuid`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "firing_id" uuid`);
        await queryRunner.query(`CREATE INDEX "idx_runs_automation_id_created_at" ON "runs" ("automation_id", "created_at") WHERE "automation_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "automations" ADD CONSTRAINT "fk_automations_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automations" ADD CONSTRAINT "fk_automations_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automations" ADD CONSTRAINT "fk_automations_owner_id" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automations" ADD CONSTRAINT "fk_automations_paused_by" FOREIGN KEY ("paused_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automations" ADD CONSTRAINT "fk_automations_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automation_firings" ADD CONSTRAINT "fk_automation_firings_automation_id" FOREIGN KEY ("automation_id") REFERENCES "automations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automation_firings" ADD CONSTRAINT "fk_automation_firings_by_user_id" FOREIGN KEY ("by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automation_notices" ADD CONSTRAINT "fk_automation_notices_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automation_notices" ADD CONSTRAINT "fk_automation_notices_automation_id" FOREIGN KEY ("automation_id") REFERENCES "automations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automation_notices" ADD CONSTRAINT "fk_automation_notices_recipient_id" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automation_notice_done" ADD CONSTRAINT "fk_automation_notice_done_notice_id" FOREIGN KEY ("notice_id") REFERENCES "automation_notices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automation_notice_done" ADD CONSTRAINT "fk_automation_notice_done_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "automation_pending" ADD CONSTRAINT "fk_automation_pending_automation_id" FOREIGN KEY ("automation_id") REFERENCES "automations"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "automation_pending" DROP CONSTRAINT "fk_automation_pending_automation_id"`);
        await queryRunner.query(`ALTER TABLE "automation_notice_done" DROP CONSTRAINT "fk_automation_notice_done_user_id"`);
        await queryRunner.query(`ALTER TABLE "automation_notice_done" DROP CONSTRAINT "fk_automation_notice_done_notice_id"`);
        await queryRunner.query(`ALTER TABLE "automation_notices" DROP CONSTRAINT "fk_automation_notices_recipient_id"`);
        await queryRunner.query(`ALTER TABLE "automation_notices" DROP CONSTRAINT "fk_automation_notices_automation_id"`);
        await queryRunner.query(`ALTER TABLE "automation_notices" DROP CONSTRAINT "fk_automation_notices_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "automation_firings" DROP CONSTRAINT "fk_automation_firings_by_user_id"`);
        await queryRunner.query(`ALTER TABLE "automation_firings" DROP CONSTRAINT "fk_automation_firings_automation_id"`);
        await queryRunner.query(`ALTER TABLE "automations" DROP CONSTRAINT "fk_automations_chat_id"`);
        await queryRunner.query(`ALTER TABLE "automations" DROP CONSTRAINT "fk_automations_paused_by"`);
        await queryRunner.query(`ALTER TABLE "automations" DROP CONSTRAINT "fk_automations_owner_id"`);
        await queryRunner.query(`ALTER TABLE "automations" DROP CONSTRAINT "fk_automations_team_id"`);
        await queryRunner.query(`ALTER TABLE "automations" DROP CONSTRAINT "fk_automations_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_automation_id_created_at"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "firing_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "automation_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automation_pending_fire_at"`);
        await queryRunner.query(`DROP TABLE "automation_pending"`);
        await queryRunner.query(`DROP TABLE "automation_notice_done"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automation_notices_created_at_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automation_notices_automation_id"`);
        await queryRunner.query(`DROP TABLE "automation_notices"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automation_firings_created_at_starting"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automation_firings_automation_id_created_at"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automation_firings_run_id"`);
        await queryRunner.query(`DROP TABLE "automation_firings"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automations_next_run_at_active"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automations_name_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automations_hook_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automations_owner_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_automations_team_id"`);
        await queryRunner.query(`DROP TABLE "automations"`);
    }

}
