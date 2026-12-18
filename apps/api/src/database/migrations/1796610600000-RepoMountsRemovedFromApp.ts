import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * A repo removed from the GitHub App's repositories (contracts/github.md, "Repos removed from the
 * App"): its mount stays, marked with when, and shows as disconnected until the repo is shared
 * with the App again.
 */
export class RepoMountsRemovedFromApp1796610600000 implements MigrationInterface {
    name = 'RepoMountsRemovedFromApp1796610600000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD "removed_from_app_at" TIMESTAMP WITH TIME ZONE`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "repo_mounts" DROP COLUMN "removed_from_app_at"`);
    }
}
