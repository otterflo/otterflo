import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Workspace plugin policy (contracts/plugins.md, "Workspace policy"): `workspace_plugin_settings`,
 * any plugin or only approved ones, and whether the desktop app may add local MCP servers;
 * `plugin_policies`, per app (a provider id or `mcp:<serverId>`) whether teams can use it and the
 * tools' locks and floors. No rows: every workspace keeps working as before (any plugin, no locks).
 */
export class PluginPolicy1797700000000 implements MigrationInterface {
    name = 'PluginPolicy1797700000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "workspace_plugin_settings" ("workspace_id" uuid NOT NULL, "mode" text NOT NULL DEFAULT 'any', "allow_local" boolean NOT NULL DEFAULT true, "updated_by" uuid, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_workspace_plugin_settings_mode_in_any_approved" CHECK ("mode" IN ('any', 'approved')), CONSTRAINT "pk_workspace_plugin_settings_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`CREATE TABLE "plugin_policies" ("workspace_id" uuid NOT NULL, "key" text NOT NULL, "allowed" boolean NOT NULL DEFAULT true, "tools" jsonb NOT NULL DEFAULT '{}', "updated_by" uuid, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_plugin_policies_key_workspace_id" PRIMARY KEY ("workspace_id", "key"))`);
        await queryRunner.query(`ALTER TABLE "workspace_plugin_settings" ADD CONSTRAINT "fk_workspace_plugin_settings_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_plugin_settings" ADD CONSTRAINT "fk_workspace_plugin_settings_updated_by" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_policies" ADD CONSTRAINT "fk_plugin_policies_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_policies" ADD CONSTRAINT "fk_plugin_policies_updated_by" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_policies" DROP CONSTRAINT "fk_plugin_policies_updated_by"`);
        await queryRunner.query(`ALTER TABLE "plugin_policies" DROP CONSTRAINT "fk_plugin_policies_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_plugin_settings" DROP CONSTRAINT "fk_workspace_plugin_settings_updated_by"`);
        await queryRunner.query(`ALTER TABLE "workspace_plugin_settings" DROP CONSTRAINT "fk_workspace_plugin_settings_workspace_id"`);
        await queryRunner.query(`DROP TABLE "plugin_policies"`);
        await queryRunner.query(`DROP TABLE "workspace_plugin_settings"`);
    }

}
