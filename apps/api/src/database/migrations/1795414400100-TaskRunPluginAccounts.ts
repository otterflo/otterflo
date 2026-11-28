import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Task runs' app accounts (contracts/plugins.md, "Task runs"): `run_storage_scopes.plugin_accounts`,
 * the accounts every member of a task run's team could use when it started, worked out with its
 * folders. Null for chat runs; a task run's row from before has its set worked out at its next
 * plugin call.
 */
export class TaskRunPluginAccounts1795414400100 implements MigrationInterface {
    name = 'TaskRunPluginAccounts1795414400100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_storage_scopes" ADD "plugin_accounts" uuid array`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_storage_scopes" DROP COLUMN "plugin_accounts"`);
    }

}
