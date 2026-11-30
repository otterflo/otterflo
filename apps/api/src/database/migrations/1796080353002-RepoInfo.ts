import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What a repo mount keeps from GitHub (contracts/github.md, "Repo info"): its summary (automatic or set
 * by hand), description, main languages, README's first lines, and when they were read.
 */
export class RepoInfo1796080353002 implements MigrationInterface {
    name = 'RepoInfo1796080353002'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD "summary" text`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD "summary_source" text`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD "description" text`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD "languages" jsonb NOT NULL DEFAULT '[]'`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD "readme" jsonb`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD "info_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD CONSTRAINT "chk_repo_mounts_summary_source" CHECK ("summary_source" IS NULL OR "summary_source" IN ('auto', 'manual'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "repo_mounts" DROP CONSTRAINT "chk_repo_mounts_summary_source"`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" DROP COLUMN "info_at"`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" DROP COLUMN "readme"`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" DROP COLUMN "languages"`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" DROP COLUMN "description"`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" DROP COLUMN "summary_source"`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" DROP COLUMN "summary"`);
    }

}
