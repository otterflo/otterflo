import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What changed in each file of a pull request, in plain words (contracts/pull-request-review.md,
 * "Plain words for each file"): written with its description, each with the content it is about.
 */
export class PullFileWords1797811000000 implements MigrationInterface {
    name = 'PullFileWords1797811000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "github_pull_bodies" ADD "files" jsonb`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "github_pull_bodies" DROP COLUMN "files"`);
    }
}
