import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Included models, a run kept to one folder, and an account setting (2026-11-24):
 * - `run_spend.included` and `included_day` mark a run on the deployment's included models;
 *   `included_spend` (per workspace and month) and `included_spend_daily` (per day, every workspace)
 *   hold and count their spend against the caps (contracts/spend.md, "Included AI");
 * - `runs.write_scope`: the one folder a run may change (`{ rootId, path }`), as onboarding's company
 *   knowledge run (contracts/onboarding.md);
 * - `user_settings`: each person's account settings, `suggest_to_colleagues` first.
 */
export class IncludedModelsAndScopedRuns1795380001502 implements MigrationInterface {
    name = 'IncludedModelsAndScopedRuns1795380001502'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_spend" ADD "included" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "run_spend" ADD "included_day" date`);
        await queryRunner.query(`CREATE TABLE "included_spend" ("workspace_id" uuid NOT NULL, "month" date NOT NULL, "spent_cents" numeric(16,4) NOT NULL DEFAULT '0', "held_cents" numeric(16,4) NOT NULL DEFAULT '0', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_included_spend_month_workspace_id" PRIMARY KEY ("workspace_id", "month"))`);
        await queryRunner.query(`ALTER TABLE "included_spend" ADD CONSTRAINT "fk_included_spend_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`CREATE TABLE "included_spend_daily" ("day" date NOT NULL, "spent_cents" numeric(16,4) NOT NULL DEFAULT '0', "held_cents" numeric(16,4) NOT NULL DEFAULT '0', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_included_spend_daily_day" PRIMARY KEY ("day"))`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "write_scope" jsonb`);
        await queryRunner.query(`CREATE TABLE "user_settings" ("user_id" uuid NOT NULL, "suggest_to_colleagues" boolean NOT NULL DEFAULT true, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "rel_user_settings_user_id" UNIQUE ("user_id"), CONSTRAINT "pk_user_settings_user_id" PRIMARY KEY ("user_id"))`);
        await queryRunner.query(`ALTER TABLE "user_settings" ADD CONSTRAINT "fk_user_settings_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "user_settings" DROP CONSTRAINT "fk_user_settings_user_id"`);
        await queryRunner.query(`DROP TABLE "user_settings"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "write_scope"`);
        await queryRunner.query(`DROP TABLE "included_spend_daily"`);
        await queryRunner.query(`ALTER TABLE "included_spend" DROP CONSTRAINT "fk_included_spend_workspace_id"`);
        await queryRunner.query(`DROP TABLE "included_spend"`);
        await queryRunner.query(`ALTER TABLE "run_spend" DROP COLUMN "included_day"`);
        await queryRunner.query(`ALTER TABLE "run_spend" DROP COLUMN "included"`);
    }

}
