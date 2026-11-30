import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * For the settings screens:
 * - when each member last made a request in the workspace (`workspace_members.last_active_at`);
 * - the MCP client (agent) that last used each API key, null after plain REST (`api_keys.last_used_by`);
 * - who added each model provider (`model_providers.added_by`, null for older providers).
 */
export class SettingsScreens1795340001001 implements MigrationInterface {
    name = 'SettingsScreens1795340001001'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "workspace_members" ADD "last_active_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "api_keys" ADD "last_used_by" jsonb`);
        await queryRunner.query(`ALTER TABLE "model_providers" ADD "added_by" uuid`);
        await queryRunner.query(`ALTER TABLE "model_providers" ADD CONSTRAINT "fk_model_providers_added_by" FOREIGN KEY ("added_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "model_providers" DROP CONSTRAINT "fk_model_providers_added_by"`);
        await queryRunner.query(`ALTER TABLE "model_providers" DROP COLUMN "added_by"`);
        await queryRunner.query(`ALTER TABLE "api_keys" DROP COLUMN "last_used_by"`);
        await queryRunner.query(`ALTER TABLE "workspace_members" DROP COLUMN "last_active_at"`);
    }

}
