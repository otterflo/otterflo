import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A rule for one of an account's tools (contracts/plugins.md, "Rules"): `api_rules`, by the API's
 * id, over its ability's rule, so one tool can differ from the others of its kind. Empty for
 * every account already here: each keeps its abilities' rules.
 */
export class PluginApiRules1797680000000 implements MigrationInterface {
    name = 'PluginApiRules1797680000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD "api_rules" jsonb NOT NULL DEFAULT '{}'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_accounts" DROP COLUMN "api_rules"`);
    }
}
