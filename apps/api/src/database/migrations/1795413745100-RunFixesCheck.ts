import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A task run started with "Fix the failing check" keeps the pull request and the check the API
 * checked (`runs.fixes_check`, contracts/github.md, "Fixing a failed check"), so secrets meant for
 * fixing failed checks reach it. Null for every other run.
 */
export class RunFixesCheck1795413745100 implements MigrationInterface {
    name = 'RunFixesCheck1795413745100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" ADD "fixes_check" jsonb`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "fixes_check"`);
    }

}
