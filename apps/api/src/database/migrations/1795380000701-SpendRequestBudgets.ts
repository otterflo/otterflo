import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Allow this run covers every monthly budget that was spent and charged the run when its person
 * asked (contracts/spend.md, "Asking to go over"): `spend_requests.budget_ids` keeps them, the
 * named budget (`budget_id`) first.
 */
export class SpendRequestBudgets1795380000701 implements MigrationInterface {
    name = 'SpendRequestBudgets1795380000701'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "spend_requests" ADD "budget_ids" uuid array NOT NULL DEFAULT '{}'`);
        await queryRunner.query(`UPDATE "spend_requests" SET "budget_ids" = ARRAY["budget_id"]`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "spend_requests" DROP COLUMN "budget_ids"`);
    }

}
