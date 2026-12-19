import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Built-in lookups (contracts/lookups.md, "Entities and migration"): a workspace's settings (its
 * monthly cap, whether new team folders start on), the switches by category and lookup for the
 * workspace and its team folders, and each month's usage by lookup and team folder. No row is the
 * default everywhere: on, no cap.
 */
export class Lookups1797640000000 implements MigrationInterface {
    name = 'Lookups1797640000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "lookup_settings" ("workspace_id" uuid NOT NULL, "monthly_cap_cents" numeric(16,4), "new_team_folders_on" boolean NOT NULL DEFAULT true, "updated_by" uuid, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_lookup_settings_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`ALTER TABLE "lookup_settings" ADD CONSTRAINT "fk_lookup_settings_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "lookup_settings" ADD CONSTRAINT "fk_lookup_settings_updated_by" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "lookup_switches" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "team_id" uuid, "target" text NOT NULL, "on" boolean NOT NULL, "answered_by_account_id" uuid, "set_by" uuid, "set_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_lookup_switches_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_lookup_switches_workspace_id" ON "lookup_switches" ("workspace_id")`);
        // Not expressible as entity decorators (declared with synchronize: false in lookup-switch.entity.ts):
        // one row per workspace, team folder (or the whole workspace) and target.
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_lookup_switches_workspace_id_team_id_target" ON "lookup_switches" ("workspace_id", (COALESCE("team_id", '00000000-0000-0000-0000-000000000000'::uuid)), "target")`);
        await queryRunner.query(`ALTER TABLE "lookup_switches" ADD CONSTRAINT "fk_lookup_switches_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "lookup_switches" ADD CONSTRAINT "fk_lookup_switches_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "lookup_switches" ADD CONSTRAINT "fk_lookup_switches_answered_by_account_id" FOREIGN KEY ("answered_by_account_id") REFERENCES "plugin_accounts"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "lookup_switches" ADD CONSTRAINT "fk_lookup_switches_set_by" FOREIGN KEY ("set_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "lookup_usage" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "month" character(7) NOT NULL, "lookup" text NOT NULL, "team_id" uuid, "calls" integer NOT NULL DEFAULT 0, "spent_cents" numeric(16,4) NOT NULL DEFAULT 0, "held_cents" numeric(16,4) NOT NULL DEFAULT 0, CONSTRAINT "pk_lookup_usage_id" PRIMARY KEY ("id"))`);
        // Not expressible as entity decorators (declared with synchronize: false in lookup-usage.entity.ts):
        // one row per workspace, month, lookup and team folder (or none).
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_lookup_usage_workspace_id_month_lookup_team_id" ON "lookup_usage" ("workspace_id", "month", "lookup", (COALESCE("team_id", '00000000-0000-0000-0000-000000000000'::uuid)))`);
        await queryRunner.query(`ALTER TABLE "lookup_usage" ADD CONSTRAINT "fk_lookup_usage_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        // Cascade, not set null: a team's rows set to none would collide with the workspace's own rows of the month.
        await queryRunner.query(`ALTER TABLE "lookup_usage" ADD CONSTRAINT "fk_lookup_usage_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "lookup_usage"`);
        await queryRunner.query(`DROP TABLE "lookup_switches"`);
        await queryRunner.query(`DROP TABLE "lookup_settings"`);
    }
}
