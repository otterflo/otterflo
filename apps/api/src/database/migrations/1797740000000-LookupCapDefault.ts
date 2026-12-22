import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Built-in lookups start with a monthly cap of $20 a workspace (contracts/lookups.md, "Entities and
 * migration"): the column's default, which a missing row means too. From here on a null cap is an
 * owner's choice of no cap. The nulls there are now came from changing another setting (or from an
 * owner who took a cap off, which the row doesn't tell apart), so they get the default as well.
 */
export class LookupCapDefault1797740000000 implements MigrationInterface {
    name = 'LookupCapDefault1797740000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "lookup_settings" ALTER COLUMN "monthly_cap_cents" SET DEFAULT '2000'`);
        await queryRunner.query(`UPDATE "lookup_settings" SET "monthly_cap_cents" = 2000 WHERE "monthly_cap_cents" IS NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "lookup_settings" ALTER COLUMN "monthly_cap_cents" DROP DEFAULT`);
    }
}
