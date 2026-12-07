import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Runs that start runs (contracts/spend.md, "Runs that start runs"): a lead's pool on its ledger
 * row: the slices its helpers going reserve (`reserved_cents`) and what its ended helpers were
 * charged (`helpers_spent_cents`). A helper's row names its lead in `parent_run_id`, which the
 * table had already.
 */
export class NestedSpend1796506000000 implements MigrationInterface {
    name = 'NestedSpend1796506000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_spend" ADD "reserved_cents" numeric(16,4) NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "run_spend" ADD "helpers_spent_cents" numeric(16,4) NOT NULL DEFAULT '0'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_spend" DROP COLUMN "helpers_spent_cents"`);
        await queryRunner.query(`ALTER TABLE "run_spend" DROP COLUMN "reserved_cents"`);
    }

}
