import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Spend controls (contracts/spend.md):
 * - `spend_budgets`: monthly budgets for the workspace, a team or a person, one per scope and subject;
 * - `spend_totals`: the ledger's totals per workspace, month and subject (spent and held);
 * - `run_spend`: what each run is charged to, and what it borrowed, holds and spent;
 * - `budget_notices`, `budget_notice_done`: the 80% and 100% Inbox items, and who marked them done;
 * - `model_prices`: workspaces' prices for OpenAI-compatible models;
 * - `agent_settings.run_budget_caps`: the largest run budget each role may start.
 */
export class SpendBudgets1795380000200 implements MigrationInterface {
    name = 'SpendBudgets1795380000200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "spend_budgets" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "scope" text NOT NULL, "limit_cents" integer NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workspace_id" uuid NOT NULL, "team_id" uuid, "user_id" uuid, "updated_by" uuid, CONSTRAINT "chk_spend_budgets_subject" CHECK (("scope" = 'workspace' AND "team_id" IS NULL AND "user_id" IS NULL) OR ("scope" = 'team' AND "team_id" IS NOT NULL AND "user_id" IS NULL) OR ("scope" = 'person' AND "user_id" IS NOT NULL AND "team_id" IS NULL)), CONSTRAINT "chk_spend_budgets_limit_cents_0" CHECK ("limit_cents" > 0), CONSTRAINT "chk_spend_budgets_scope_in_workspace_team_person" CHECK ("scope" IN ('workspace', 'team', 'person')), CONSTRAINT "pk_spend_budgets_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_spend_budgets_workspace_id_scope_subject" ON "spend_budgets" ("workspace_id", "scope", COALESCE("team_id", "user_id", '00000000-0000-0000-0000-000000000000'::uuid))`);
        await queryRunner.query(`CREATE INDEX "idx_spend_budgets_workspace_id" ON "spend_budgets"  ("workspace_id") `);
        await queryRunner.query(`CREATE TABLE "budget_notices" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "budget_id" uuid NOT NULL, "month" date NOT NULL, "level" integer NOT NULL, "limit_cents" integer NOT NULL, "spent_cents" numeric(16,4) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_budget_notices_budget_id_level_limit_cents_month" UNIQUE ("budget_id", "month", "level", "limit_cents"), CONSTRAINT "chk_budget_notices_level_in_80_100" CHECK ("level" IN (80, 100)), CONSTRAINT "pk_budget_notices_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_budget_notices_created_at_workspace_id" ON "budget_notices"  ("workspace_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "budget_notice_done" ("notice_id" uuid NOT NULL, "user_id" uuid NOT NULL, "done_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_budget_notice_done_notice_id_user_id" PRIMARY KEY ("notice_id", "user_id"))`);
        await queryRunner.query(`CREATE TABLE "model_prices" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "provider" text NOT NULL, "model" text NOT NULL, "input_usd_per_m_tok" numeric(12,6) NOT NULL, "output_usd_per_m_tok" numeric(12,6) NOT NULL, "cached_input_usd_per_m_tok" numeric(12,6), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_by" uuid, CONSTRAINT "uq_model_prices_model_provider_workspace_id" UNIQUE ("workspace_id", "provider", "model"), CONSTRAINT "chk_model_prices_provider_in_openai_compatible" CHECK ("provider" IN ('openai-compatible')), CONSTRAINT "pk_model_prices_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "run_spend" ("run_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "month" date NOT NULL, "user_id" uuid NOT NULL, "team_id" uuid, "parent_run_id" uuid, "money" boolean NOT NULL DEFAULT true, "limit_cents" integer NOT NULL, "borrowed_cents" numeric(16,4) NOT NULL DEFAULT '0', "held_cents" numeric(16,4) NOT NULL DEFAULT '0', "spent_cents" numeric(16,4) NOT NULL DEFAULT '0', "priced" boolean NOT NULL DEFAULT true, "refused" jsonb, "settled_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_run_spend_run_id" PRIMARY KEY ("run_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_run_spend_month_workspace_id" ON "run_spend"  ("workspace_id", "month") `);
        await queryRunner.query(`CREATE TABLE "spend_totals" ("workspace_id" uuid NOT NULL, "month" date NOT NULL, "scope" text NOT NULL, "subject_id" uuid NOT NULL, "spent_cents" numeric(16,4) NOT NULL DEFAULT '0', "held_cents" numeric(16,4) NOT NULL DEFAULT '0', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_spend_totals_month_scope_subject_id_workspace_id" PRIMARY KEY ("workspace_id", "month", "scope", "subject_id"))`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD "run_budget_caps" jsonb`);
        await queryRunner.query(`ALTER TABLE "spend_budgets" ADD CONSTRAINT "fk_spend_budgets_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_budgets" ADD CONSTRAINT "fk_spend_budgets_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_budgets" ADD CONSTRAINT "fk_spend_budgets_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_budgets" ADD CONSTRAINT "fk_spend_budgets_updated_by" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "budget_notices" ADD CONSTRAINT "fk_budget_notices_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "budget_notices" ADD CONSTRAINT "fk_budget_notices_budget_id" FOREIGN KEY ("budget_id") REFERENCES "spend_budgets"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "budget_notice_done" ADD CONSTRAINT "fk_budget_notice_done_notice_id" FOREIGN KEY ("notice_id") REFERENCES "budget_notices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "budget_notice_done" ADD CONSTRAINT "fk_budget_notice_done_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "model_prices" ADD CONSTRAINT "fk_model_prices_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "model_prices" ADD CONSTRAINT "fk_model_prices_updated_by" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "run_spend" ADD CONSTRAINT "fk_run_spend_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_totals" ADD CONSTRAINT "fk_spend_totals_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "spend_totals" DROP CONSTRAINT "fk_spend_totals_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "run_spend" DROP CONSTRAINT "fk_run_spend_run_id"`);
        await queryRunner.query(`ALTER TABLE "model_prices" DROP CONSTRAINT "fk_model_prices_updated_by"`);
        await queryRunner.query(`ALTER TABLE "model_prices" DROP CONSTRAINT "fk_model_prices_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "budget_notice_done" DROP CONSTRAINT "fk_budget_notice_done_user_id"`);
        await queryRunner.query(`ALTER TABLE "budget_notice_done" DROP CONSTRAINT "fk_budget_notice_done_notice_id"`);
        await queryRunner.query(`ALTER TABLE "budget_notices" DROP CONSTRAINT "fk_budget_notices_budget_id"`);
        await queryRunner.query(`ALTER TABLE "budget_notices" DROP CONSTRAINT "fk_budget_notices_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "spend_budgets" DROP CONSTRAINT "fk_spend_budgets_updated_by"`);
        await queryRunner.query(`ALTER TABLE "spend_budgets" DROP CONSTRAINT "fk_spend_budgets_user_id"`);
        await queryRunner.query(`ALTER TABLE "spend_budgets" DROP CONSTRAINT "fk_spend_budgets_team_id"`);
        await queryRunner.query(`ALTER TABLE "spend_budgets" DROP CONSTRAINT "fk_spend_budgets_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP COLUMN "run_budget_caps"`);
        await queryRunner.query(`DROP TABLE "spend_totals"`);
        await queryRunner.query(`DROP INDEX "public"."idx_run_spend_month_workspace_id"`);
        await queryRunner.query(`DROP TABLE "run_spend"`);
        await queryRunner.query(`DROP TABLE "model_prices"`);
        await queryRunner.query(`DROP TABLE "budget_notice_done"`);
        await queryRunner.query(`DROP INDEX "public"."idx_budget_notices_created_at_workspace_id"`);
        await queryRunner.query(`DROP TABLE "budget_notices"`);
        await queryRunner.query(`DROP INDEX "public"."idx_spend_budgets_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_spend_budgets_workspace_id_scope_subject"`);
        await queryRunner.query(`DROP TABLE "spend_budgets"`);
    }

}
