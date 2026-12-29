import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The sections a person took out of their menu (contracts/side-panel.md, "UI settings"); null, as in
 * every row already here: all of them show. A column of its own, because 0.33.0 makes the document
 * in `settings` anew from the groups it knows on each save, and would drop a group it doesn't. No
 * check on the names, so a later version can add one.
 */
export class HiddenApps1797830000000 implements MigrationInterface {
    name = 'HiddenApps1797830000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ui_settings" ADD "hidden_apps" text array`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ui_settings" DROP COLUMN "hidden_apps"`);
    }
}
