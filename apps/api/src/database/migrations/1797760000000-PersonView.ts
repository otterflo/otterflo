import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Whether the web app shows a person more detail (contracts/product-api.md, "More detail"). Null for
 * everyone so far: they never chose, which reads as `simple`.
 */
export class PersonView1797760000000 implements MigrationInterface {
    name = 'PersonView1797760000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "user_settings" ADD "view" text`);
        await queryRunner.query(`ALTER TABLE "user_settings" ADD CONSTRAINT "chk_user_settings_view_is_null_or_view_in_simple_detailed" CHECK ("view" IS NULL OR "view" IN ('simple', 'detailed'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "user_settings" DROP CONSTRAINT "chk_user_settings_view_is_null_or_view_in_simple_detailed"`);
        await queryRunner.query(`ALTER TABLE "user_settings" DROP COLUMN "view"`);
    }
}
