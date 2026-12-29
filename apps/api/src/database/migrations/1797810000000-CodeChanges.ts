import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The changes across a workspace's repos (contracts/github.md, "Changes across repos"): whether a
 * conversation's pull request merges as GitHub last said, the commit and time of that answer, and
 * its size at that commit; and the order its merged changes are listed in.
 */
export class CodeChanges1797810000000 implements MigrationInterface {
    name = 'CodeChanges1797810000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "merge_state" text`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "merge_state_sha" text`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "merge_state_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "pr_additions" integer`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "pr_deletions" integer`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD "pr_files" integer`);
        await queryRunner.query(`CREATE INDEX "idx_github_task_branches_workspace_id_merged_at" ON "github_task_branches" ("workspace_id", "merged_at" DESC, "id") WHERE "pr_state" = 'merged'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_github_task_branches_workspace_id_merged_at"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "pr_files"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "pr_deletions"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "pr_additions"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "merge_state_at"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "merge_state_sha"`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" DROP COLUMN "merge_state"`);
    }
}
