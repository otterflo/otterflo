import { MigrationInterface, QueryRunner } from "typeorm";

export class AgentRuns1795325250109 implements MigrationInterface {
    name = 'AgentRuns1795325250109'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "agent_settings" ("workspace_id" uuid NOT NULL, "default_agent" text, "default_model" jsonb, "default_budget" jsonb, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_agent_settings_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`CREATE TABLE "runs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "kind" text NOT NULL, "task_id" text, "agent" jsonb NOT NULL, "model" jsonb NOT NULL, "status" text NOT NULL DEFAULT 'queued', "budget" jsonb NOT NULL, "usage" jsonb NOT NULL DEFAULT '{"costCents": 0, "inputTokens": 0, "outputTokens": 0}', "sandbox" jsonb, "instruction" text NOT NULL, "summary" text, "error" text, "changed_files" jsonb NOT NULL DEFAULT '[]', "stopped_by" jsonb, "last_seq" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "started_at" TIMESTAMP WITH TIME ZONE, "finished_at" TIMESTAMP WITH TIME ZONE, "ended_hook_at" TIMESTAMP WITH TIME ZONE, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workspace_id" uuid NOT NULL, "chat_id" uuid, "message_id" uuid, "started_by" uuid NOT NULL, CONSTRAINT "chk_r_statu_in_queue_runni_waiti_appro_finis_faile_stopp" CHECK ("status" IN ('queued', 'running', 'waiting_approval', 'finished', 'failed', 'stopped')), CONSTRAINT "chk_runs_kind_in_chat_task" CHECK ("kind" IN ('chat', 'task')), CONSTRAINT "pk_runs_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_runs_started_by" ON "runs"  ("started_by") `);
        await queryRunner.query(`CREATE INDEX "idx_runs_task_id_workspace_id" ON "runs"  ("workspace_id", "task_id") `);
        await queryRunner.query(`CREATE INDEX "idx_runs_chat_id_created_at" ON "runs"  ("chat_id", "created_at") `);
        await queryRunner.query(`CREATE INDEX "idx_runs_created_at_workspace_id" ON "runs"  ("workspace_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "approvals" ("id" uuid NOT NULL, "tool" text NOT NULL, "title" text NOT NULL, "details" text NOT NULL, "input" jsonb NOT NULL DEFAULT '{}', "status" text NOT NULL DEFAULT 'pending', "decision" text, "message" text, "decided_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "run_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "requested_for" uuid NOT NULL, "decided_by" uuid, CONSTRAINT "chk_a_decisi_is_null_or_decisi_in_allow_once_always_allow_deny" CHECK ("decision" IS NULL OR "decision" IN ('allow_once', 'always_allow', 'deny')), CONSTRAINT "chk_approvals_status_in_pending_allowed_denied_canceled" CHECK ("status" IN ('pending', 'allowed', 'denied', 'canceled')), CONSTRAINT "pk_approvals_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_approvals_run_id" ON "approvals"  ("run_id") `);
        await queryRunner.query(`CREATE INDEX "idx_approvals_created_at_requested_for_status_workspace_id" ON "approvals"  ("workspace_id", "requested_for", "status", "created_at") `);
        await queryRunner.query(`CREATE TABLE "model_providers" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "provider" text NOT NULL, "label" text NOT NULL, "base_url" text, "api_key_sealed" text, "models" jsonb NOT NULL DEFAULT '[]', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workspace_id" uuid NOT NULL, CONSTRAINT "chk_m_p_provid_in_anthro_openai_google_mistra_openai_compat" CHECK ("provider" IN ('anthropic', 'openai', 'google', 'mistral', 'openai-compatible')), CONSTRAINT "pk_model_providers_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_model_providers_workspace_id" ON "model_providers"  ("workspace_id") `);
        await queryRunner.query(`CREATE TABLE "run_events" ("run_id" uuid NOT NULL, "seq" integer NOT NULL, "type" text NOT NULL, "data" jsonb NOT NULL, "stream_id" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_run_events_stream_id" UNIQUE ("stream_id"), CONSTRAINT "pk_run_events_run_id_seq" PRIMARY KEY ("run_id", "seq"))`);
        await queryRunner.query(`CREATE TABLE "tool_rules" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "tool" text NOT NULL, "rule" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workspace_id" uuid NOT NULL, "user_id" uuid, CONSTRAINT "chk_tool_rules_rule_in_allowed_ask_off" CHECK ("rule" IN ('allowed', 'ask', 'off')), CONSTRAINT "pk_tool_rules_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_tool_rules_workspace_id" ON "tool_rules"  ("workspace_id") `);
        // Not expressible as entity decorators (declared with synchronize: false in tool-rule.entity.ts):
        // one workspace rule and one personal rule per tool.
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_tool_rules_workspace_id_tool" ON "tool_rules" ("workspace_id", "tool") WHERE "user_id" IS NULL`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_tool_rules_workspace_id_user_id_tool" ON "tool_rules" ("workspace_id", "user_id", "tool") WHERE "user_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "chats" ADD "agent_id" text`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "run_id" uuid`);
        await queryRunner.query(`CREATE INDEX "idx_chat_messages_run_id" ON "chat_messages"  ("run_id") `);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD CONSTRAINT "fk_agent_settings_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "fk_runs_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "fk_runs_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "fk_runs_message_id" FOREIGN KEY ("message_id") REFERENCES "chat_messages"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "fk_runs_started_by" FOREIGN KEY ("started_by") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_requested_for" FOREIGN KEY ("requested_for") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_decided_by" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "model_providers" ADD CONSTRAINT "fk_model_providers_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "run_events" ADD CONSTRAINT "fk_run_events_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "tool_rules" ADD CONSTRAINT "fk_tool_rules_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "tool_rules" ADD CONSTRAINT "fk_tool_rules_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "tool_rules" DROP CONSTRAINT "fk_tool_rules_user_id"`);
        await queryRunner.query(`ALTER TABLE "tool_rules" DROP CONSTRAINT "fk_tool_rules_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "run_events" DROP CONSTRAINT "fk_run_events_run_id"`);
        await queryRunner.query(`ALTER TABLE "model_providers" DROP CONSTRAINT "fk_model_providers_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "fk_approvals_decided_by"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "fk_approvals_requested_for"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "fk_approvals_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "fk_approvals_run_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "fk_runs_started_by"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "fk_runs_message_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "fk_runs_chat_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "fk_runs_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP CONSTRAINT "fk_agent_settings_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_messages_run_id"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "run_id"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP COLUMN "agent_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_tool_rules_workspace_id_user_id_tool"`);
        await queryRunner.query(`DROP INDEX "public"."uq_tool_rules_workspace_id_tool"`);
        await queryRunner.query(`DROP INDEX "public"."idx_tool_rules_workspace_id"`);
        await queryRunner.query(`DROP TABLE "tool_rules"`);
        await queryRunner.query(`DROP TABLE "run_events"`);
        await queryRunner.query(`DROP INDEX "public"."idx_model_providers_workspace_id"`);
        await queryRunner.query(`DROP TABLE "model_providers"`);
        await queryRunner.query(`DROP INDEX "public"."idx_approvals_created_at_requested_for_status_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_approvals_run_id"`);
        await queryRunner.query(`DROP TABLE "approvals"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_created_at_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_chat_id_created_at"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_task_id_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_started_by"`);
        await queryRunner.query(`DROP TABLE "runs"`);
        await queryRunner.query(`DROP TABLE "agent_settings"`);
    }

}
