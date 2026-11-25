import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Company lookups keep their email address and client address for 30 days
 * (contracts/onboarding.md, "Company lookup"): after that the daily retention job clears them on
 * the lookups a workspace was made from, and deletes the others. So `email` may be null.
 */
export class LookupEmailRetention1795413300400 implements MigrationInterface {
    name = 'LookupEmailRetention1795413300400'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "onboarding_lookups" ALTER COLUMN "email" DROP NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM "onboarding_lookups" WHERE "email" IS NULL`);
        await queryRunner.query(`ALTER TABLE "onboarding_lookups" ALTER COLUMN "email" SET NOT NULL`);
    }

}
