import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * GitHub (contracts/github.md): `github_installations`, one link per workspace, with the provider
 * that made it; `repo_mounts`, repos
 * mounted at paths in team folders; `github_task_branches`, a task's branch in a repo and its
 * linked pull request. Routines gain GitHub triggers (contracts/routines.md, "GitHub"): firings
 * may be `github`, with their event in `routine_firings.github`.
 */
export class GithubRepos1795413437100 implements MigrationInterface {
    name = 'GithubRepos1795413437100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "github_installations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "provider" text NOT NULL DEFAULT 'direct', "installation_id" text NOT NULL, "account_login" text NOT NULL, "account_type" text NOT NULL, "repository_selection" text NOT NULL, "suspended_at" TIMESTAMP WITH TIME ZONE, "installed_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_github_installations_workspace_id" UNIQUE ("workspace_id"), CONSTRAINT "uq_github_installations_installation_id" UNIQUE ("installation_id"), CONSTRAINT "pk_github_installations_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "github_installations" ADD CONSTRAINT "fk_github_installations_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "github_installations" ADD CONSTRAINT "fk_github_installations_installed_by" FOREIGN KEY ("installed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "repo_mounts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "team_id" uuid NOT NULL, "subpath" text NOT NULL, "repo" text NOT NULL, "repo_id" text NOT NULL, "default_branch" text NOT NULL, "installation_id" text NOT NULL, "private" boolean NOT NULL DEFAULT true, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_repo_mounts_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_repo_mounts_workspace_id" ON "repo_mounts" ("workspace_id") `);
        await queryRunner.query(`CREATE INDEX "idx_repo_mounts_team_id" ON "repo_mounts" ("team_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_repo_mounts_workspace_id_lower_repo" ON "repo_mounts" ("workspace_id", lower("repo"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_repo_mounts_team_id_lower_subpath" ON "repo_mounts" ("team_id", lower("subpath"))`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD CONSTRAINT "fk_repo_mounts_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD CONSTRAINT "fk_repo_mounts_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "repo_mounts" ADD CONSTRAINT "fk_repo_mounts_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "github_task_branches" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "mount_id" uuid NOT NULL, "task_id" text NOT NULL, "branch" text NOT NULL, "base_branch" text NOT NULL, "started_by" uuid, "last_run_id" uuid, "pushed_sha" text, "pushed_at" TIMESTAMP WITH TIME ZONE, "pr_number" integer, "pr_url" text, "pr_title" text, "pr_state" text, "pr_draft" boolean NOT NULL DEFAULT false, "head_sha" text, "merged_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_github_task_branches_mount_id_task_id" UNIQUE ("mount_id", "task_id"), CONSTRAINT "uq_github_task_branches_branch_mount_id" UNIQUE ("mount_id", "branch"), CONSTRAINT "chk_g_t_b_pr_state_is_null_or_pr_state_in_open_closed_merged" CHECK ("pr_state" IS NULL OR "pr_state" IN ('open', 'closed', 'merged')), CONSTRAINT "pk_github_task_branches_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_github_task_branches_workspace_id" ON "github_task_branches" ("workspace_id") `);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD CONSTRAINT "fk_github_task_branches_mount_id" FOREIGN KEY ("mount_id") REFERENCES "repo_mounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "github_task_branches" ADD CONSTRAINT "fk_github_task_branches_started_by" FOREIGN KEY ("started_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "routine_firings" ADD "github" jsonb`);
        await queryRunner.query(`ALTER TABLE "routine_firings" DROP CONSTRAINT "chk_routi_firin_trigger_kind_in_schedule_event_webhook_manual"`);
        await queryRunner.query(`ALTER TABLE "routine_firings" ADD CONSTRAINT "chk_ro_fi_trigger_kind_in_schedule_event_webhook_manual_github" CHECK ("trigger_kind" IN ('schedule', 'event', 'webhook', 'manual', 'github'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM "routine_firings" WHERE "trigger_kind" = 'github'`);
        await queryRunner.query(`ALTER TABLE "routine_firings" DROP CONSTRAINT "chk_ro_fi_trigger_kind_in_schedule_event_webhook_manual_github"`);
        await queryRunner.query(`ALTER TABLE "routine_firings" ADD CONSTRAINT "chk_routi_firin_trigger_kind_in_schedule_event_webhook_manual" CHECK ("trigger_kind" IN ('schedule', 'event', 'webhook', 'manual'))`);
        await queryRunner.query(`ALTER TABLE "routine_firings" DROP COLUMN "github"`);
        await queryRunner.query(`DROP TABLE "github_task_branches"`);
        await queryRunner.query(`DROP TABLE "repo_mounts"`);
        await queryRunner.query(`DROP TABLE "github_installations"`);
    }

}
