import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Pull requests' AI-written descriptions count against the included caps too, as search answers
 * do (contracts/spend.md, "Included AI"): the day a call on the included models was held in, so
 * settling it lets go of that day's hold.
 */
export class PullRequestRewritesIncludedDay1796640000100 implements MigrationInterface {
    name = 'PullRequestRewritesIncludedDay1796640000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "pull_request_rewrites" ADD "included_day" date`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "pull_request_rewrites" DROP COLUMN "included_day"`);
    }
}
