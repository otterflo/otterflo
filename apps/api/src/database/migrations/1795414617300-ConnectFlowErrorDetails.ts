import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Why a connect flow failed, beyond its code (contracts/plugins.md, "ConnectFlow"): the provider
 * account the person signed in as, and the account of the workspace that already holds it, for
 * the dialog's endings (W151). Never a token.
 */
export class ConnectFlowErrorDetails1795414617300 implements MigrationInterface {
    name = 'ConnectFlowErrorDetails1795414617300'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" ADD "error_details" jsonb`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" DROP COLUMN "error_details"`);
    }

}
