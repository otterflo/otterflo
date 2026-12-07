import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The agents a routine's runs may start (contracts/routines.md, "Agents its runs start"):
 * `limits.maxHelpers`, 0 by default, so a routine's runs get no helper tools until its owner turns
 * them on. The workspace's `helpers.routines.maxPerLead` caps it below 50.
 */
export class RoutineMaxHelpers1796507000100 implements MigrationInterface {
    name = 'RoutineMaxHelpers1796507000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "routines" ADD "max_helpers" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "routines" ADD CONSTRAINT "chk_routines_max_helpers_between_0_and_50" CHECK ("max_helpers" BETWEEN 0 AND 50)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT "chk_routines_max_helpers_between_0_and_50"`);
        await queryRunner.query(`ALTER TABLE "routines" DROP COLUMN "max_helpers"`);
    }

}
