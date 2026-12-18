import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What agents changed in repos (contracts/git-changes.md, "What is stored"): each turn's changes
 * per repo (`git_turn_changes`), the whole branch as its latest turn left it
 * (`git_branch_snapshots`), Undo this turn (`git_turn_undos`, once per turn and repo unless the
 * last one failed), and each person's Viewed marks and the head they last saw a branch at
 * (`git_file_views`, `git_branch_seen`). Rows go with their run, mount, branch and person.
 */
export class GitTurnChanges1796620000000 implements MigrationInterface {
    name = 'GitTurnChanges1796620000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "git_turn_changes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "run_id" uuid NOT NULL, "turn" integer NOT NULL, "mount_id" uuid NOT NULL, "branch_id" uuid NOT NULL, "task_id" text, "chat_id" uuid, "repo" text NOT NULL, "branch" text NOT NULL, "base_branch" text NOT NULL, "start_sha" text NOT NULL, "end_sha" text NOT NULL, "start_clean" boolean NOT NULL, "end_clean" boolean NOT NULL, "start_tree" text, "commits" jsonb NOT NULL DEFAULT '[]', "commit_count" integer NOT NULL DEFAULT '0', "files" jsonb NOT NULL DEFAULT '[]', "more_files" jsonb NOT NULL DEFAULT '{"count": 0, "additions": 0, "deletions": 0}', "additions" integer NOT NULL DEFAULT '0', "deletions" integer NOT NULL DEFAULT '0', "patch" text, "patch_bytes" integer NOT NULL DEFAULT '0', "title" text NOT NULL DEFAULT '', "pushed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_git_turn_changes_run_turn_mount" UNIQUE ("run_id", "turn", "mount_id"), CONSTRAINT "pk_git_turn_changes_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_git_turn_changes_workspace_id" ON "git_turn_changes" ("workspace_id") `);
        await queryRunner.query(`CREATE INDEX "idx_git_turn_changes_chat_id" ON "git_turn_changes" ("chat_id") `);
        await queryRunner.query(`CREATE INDEX "idx_git_turn_changes_branch_id_created_at" ON "git_turn_changes" ("branch_id", "created_at") `);
        await queryRunner.query(`ALTER TABLE "git_turn_changes" ADD CONSTRAINT "fk_git_turn_changes_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "git_turn_changes" ADD CONSTRAINT "fk_git_turn_changes_mount_id" FOREIGN KEY ("mount_id") REFERENCES "repo_mounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "git_turn_changes" ADD CONSTRAINT "fk_git_turn_changes_branch_id" FOREIGN KEY ("branch_id") REFERENCES "github_task_branches"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "git_branch_snapshots" ("branch_id" uuid NOT NULL, "run_id" uuid NOT NULL, "turn" integer NOT NULL, "merge_base" text NOT NULL, "head_sha" text NOT NULL, "files" jsonb NOT NULL DEFAULT '[]', "more_files" jsonb NOT NULL DEFAULT '{"count": 0, "additions": 0, "deletions": 0}', "additions" integer NOT NULL DEFAULT '0', "deletions" integer NOT NULL DEFAULT '0', "patch" text, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "rel_git_branch_snapshots_branch_id" UNIQUE ("branch_id"), CONSTRAINT "pk_git_branch_snapshots_branch_id" PRIMARY KEY ("branch_id"))`);
        await queryRunner.query(`ALTER TABLE "git_branch_snapshots" ADD CONSTRAINT "fk_git_branch_snapshots_branch_id" FOREIGN KEY ("branch_id") REFERENCES "github_task_branches"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "git_turn_undos" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "run_id" uuid NOT NULL, "turn" integer NOT NULL, "mount_id" uuid NOT NULL, "branch_id" uuid NOT NULL, "mode" text NOT NULL, "state" text NOT NULL, "sha" text, "conflict_files" jsonb NOT NULL DEFAULT '[]', "message" text, "requested_by" uuid, "session_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "settled_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_git_turn_undos_mode" CHECK ("mode" IN ('drop', 'revert')), CONSTRAINT "chk_git_turn_undos_state" CHECK ("state" IN ('pending', 'done', 'conflict', 'failed', 'moot')), CONSTRAINT "pk_git_turn_undos_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_git_turn_undos_workspace_id" ON "git_turn_undos" ("workspace_id") `);
        await queryRunner.query(`CREATE INDEX "idx_git_turn_undos_session_id_pending" ON "git_turn_undos" ("session_id") WHERE "state" = 'pending'`);
        // One undo per turn and repo, unless the last one failed (contracts/git-changes.md, "Who and when").
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_git_turn_undos_run_turn_mount" ON "git_turn_undos" ("run_id", "turn", "mount_id") WHERE "state" <> 'failed'`);
        await queryRunner.query(`ALTER TABLE "git_turn_undos" ADD CONSTRAINT "fk_git_turn_undos_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "git_turn_undos" ADD CONSTRAINT "fk_git_turn_undos_mount_id" FOREIGN KEY ("mount_id") REFERENCES "repo_mounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "git_turn_undos" ADD CONSTRAINT "fk_git_turn_undos_branch_id" FOREIGN KEY ("branch_id") REFERENCES "github_task_branches"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "git_turn_undos" ADD CONSTRAINT "fk_git_turn_undos_requested_by" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "git_file_views" ("user_id" uuid NOT NULL, "mount_id" uuid NOT NULL, "branch" text NOT NULL, "path" text NOT NULL, "blob_sha" text NOT NULL, "viewed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_git_file_views_user_id_mount_id_branch_path" PRIMARY KEY ("user_id", "mount_id", "branch", "path"))`);
        await queryRunner.query(`ALTER TABLE "git_file_views" ADD CONSTRAINT "fk_git_file_views_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "git_file_views" ADD CONSTRAINT "fk_git_file_views_mount_id" FOREIGN KEY ("mount_id") REFERENCES "repo_mounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "git_branch_seen" ("user_id" uuid NOT NULL, "mount_id" uuid NOT NULL, "branch" text NOT NULL, "sha" text NOT NULL, "seen_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_git_branch_seen_user_id_mount_id_branch" PRIMARY KEY ("user_id", "mount_id", "branch"))`);
        await queryRunner.query(`ALTER TABLE "git_branch_seen" ADD CONSTRAINT "fk_git_branch_seen_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "git_branch_seen" ADD CONSTRAINT "fk_git_branch_seen_mount_id" FOREIGN KEY ("mount_id") REFERENCES "repo_mounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "git_branch_seen"`);
        await queryRunner.query(`DROP TABLE "git_file_views"`);
        await queryRunner.query(`DROP TABLE "git_turn_undos"`);
        await queryRunner.query(`DROP TABLE "git_branch_snapshots"`);
        await queryRunner.query(`DROP TABLE "git_turn_changes"`);
    }
}
