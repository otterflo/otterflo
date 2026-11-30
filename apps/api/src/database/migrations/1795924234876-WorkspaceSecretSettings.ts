import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * `secretsOnServers` (contracts/run-locations.md, "Secrets on a server"): where a workspace's
 * secrets may go beyond Otterflo's own sandboxes. A workspace without a row has `team`.
 */

export class WorkspaceSecretSettings1795924234876 implements MigrationInterface {
    name = 'WorkspaceSecretSettings1795924234876'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "workspace_secret_settings" ("workspace_id" uuid NOT NULL, "secrets_on_servers" text NOT NULL DEFAULT 'team', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_by" uuid, CONSTRAINT "chk_workspa_secret_setting_secrets_on_servers_in_team_all_none" CHECK ("secrets_on_servers" IN ('team', 'all', 'none')), CONSTRAINT "pk_workspace_secret_settings_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`ALTER TABLE "workspace_secret_settings" ADD CONSTRAINT "fk_workspace_secret_settings_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_secret_settings" ADD CONSTRAINT "fk_workspace_secret_settings_updated_by" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "workspace_secret_settings" DROP CONSTRAINT "fk_workspace_secret_settings_updated_by"`);
        await queryRunner.query(`ALTER TABLE "workspace_secret_settings" DROP CONSTRAINT "fk_workspace_secret_settings_workspace_id"`);
        await queryRunner.query(`DROP TABLE "workspace_secret_settings"`);
    }

}
