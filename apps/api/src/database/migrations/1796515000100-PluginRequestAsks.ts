import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * `plugin_requests.asks`: when a request was asked within the last day, asking again included
 * (contracts/plugins.md, "Asking an admin"). Every ask counts toward a person's 20 a day; asking
 * again no longer clears each owner's and admin's Done.
 */
export class PluginRequestAsks1796515000100 implements MigrationInterface {
    name = 'PluginRequestAsks1796515000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_requests" ADD "asks" TIMESTAMP WITH TIME ZONE array NOT NULL DEFAULT '{}'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_requests" DROP COLUMN "asks"`);
    }
}
