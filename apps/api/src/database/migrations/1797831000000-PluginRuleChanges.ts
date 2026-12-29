import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What changed in what agents may do with a plugin (contracts/plugins.md, "What changed"): a line for
 * each rule of a connected account or a custom plugin, written with the change. `ability` or `api`
 * says whose rule it is, `label` its words then; `by_policy` is the workspace's policy changing what
 * holds. `run_id` is the agent's run and no foreign key: a chat that goes takes its runs with it.
 * Nothing is written for the changes made before this.
 */
export class PluginRuleChanges1797831000000 implements MigrationInterface {
    name = 'PluginRuleChanges1797831000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "plugin_rule_changes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "account_id" uuid, "mcp_server_id" uuid, "ability" text, "api" text, "label" text NOT NULL, "from_rule" text NOT NULL, "to_rule" text NOT NULL, "user_id" uuid, "run_id" uuid, "by_policy" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_plugin_rule_changes_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_rule_changes_account_id_created_at" ON "plugin_rule_changes" ("account_id", "created_at" DESC)`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_rule_changes_mcp_server_id_created_at" ON "plugin_rule_changes" ("mcp_server_id", "created_at" DESC)`);
        await queryRunner.query(`ALTER TABLE "plugin_rule_changes" ADD CONSTRAINT "fk_plugin_rule_changes_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_rule_changes" ADD CONSTRAINT "fk_plugin_rule_changes_account_id" FOREIGN KEY ("account_id") REFERENCES "plugin_accounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_rule_changes" ADD CONSTRAINT "fk_plugin_rule_changes_mcp_server_id" FOREIGN KEY ("mcp_server_id") REFERENCES "mcp_servers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_rule_changes" ADD CONSTRAINT "fk_plugin_rule_changes_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "plugin_rule_changes"`);
    }
}
