import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The pull request page (contracts/pull-request-review.md, "What is stored"): the comments, replies
 * and reviews Otterflo posted (`github_posted_comments`), people's draft line comments
 * (`github_review_drafts`), how each description was last written (`github_pull_bodies`) and the
 * AI-written descriptions' cost (`pull_request_rewrites`, no text). Everything goes with its mount.
 */
export class PullRequestReview1796640000000 implements MigrationInterface {
    name = 'PullRequestReview1796640000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "github_posted_comments" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "mount_id" uuid NOT NULL, "repo" text NOT NULL, "pr_number" integer NOT NULL, "github_id" text NOT NULL, "node_id" text, "kind" text NOT NULL, "user_id" uuid, "run_id" uuid, "acted_as" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_github_posted_comments_kind" CHECK ("kind" IN ('comment', 'line_comment', 'reply', 'review')), CONSTRAINT "chk_github_posted_comments_acted_as" CHECK ("acted_as" IN ('app', 'person')), CONSTRAINT "pk_github_posted_comments_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_github_posted_comments_mount_id_pr_number" ON "github_posted_comments" ("mount_id", "pr_number") `);
        await queryRunner.query(`CREATE INDEX "idx_github_posted_comments_github_id" ON "github_posted_comments" ("github_id") `);
        await queryRunner.query(`ALTER TABLE "github_posted_comments" ADD CONSTRAINT "fk_github_posted_comments_mount_id" FOREIGN KEY ("mount_id") REFERENCES "repo_mounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "github_review_drafts" ("id" uuid NOT NULL, "user_id" uuid NOT NULL, "mount_id" uuid NOT NULL, "pr_number" integer NOT NULL, "anchor" jsonb NOT NULL, "commit_id" text NOT NULL, "body" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_github_review_drafts_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_github_review_drafts_user_id_mount_id_pr_number" ON "github_review_drafts" ("user_id", "mount_id", "pr_number") `);
        await queryRunner.query(`ALTER TABLE "github_review_drafts" ADD CONSTRAINT "fk_github_review_drafts_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "github_review_drafts" ADD CONSTRAINT "fk_github_review_drafts_mount_id" FOREIGN KEY ("mount_id") REFERENCES "repo_mounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "github_pull_bodies" ("mount_id" uuid NOT NULL, "pr_number" integer NOT NULL, "source" text NOT NULL, "by_user_id" uuid, "run_id" uuid, "body_sha256" text, "at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "chk_github_pull_bodies_source" CHECK ("source" IN ('opened', 'summary', 'agent', 'ai', 'person', 'github')), CONSTRAINT "pk_github_pull_bodies_mount_id_pr_number" PRIMARY KEY ("mount_id", "pr_number"))`);
        await queryRunner.query(`ALTER TABLE "github_pull_bodies" ADD CONSTRAINT "fk_github_pull_bodies_mount_id" FOREIGN KEY ("mount_id") REFERENCES "repo_mounts"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "pull_request_rewrites" ("id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "team_id" uuid, "mode" text NOT NULL, "run_id" uuid, "mount_id" uuid, "pr_number" integer, "model" jsonb NOT NULL, "status" text NOT NULL DEFAULT 'rewriting', "month" date NOT NULL, "included" boolean NOT NULL DEFAULT false, "priced" boolean NOT NULL DEFAULT true, "worst_cents" numeric(16,4) NOT NULL DEFAULT '0', "held_cents" numeric(16,4) NOT NULL DEFAULT '0', "spent_cents" numeric(16,4) NOT NULL DEFAULT '0', "cost_cents" numeric(16,4), "input_tokens" integer NOT NULL DEFAULT '0', "output_tokens" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "settled_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_pull_request_rewrites_mode" CHECK ("mode" IN ('open', 'rewrite')), CONSTRAINT "chk_pull_request_rewrites_status" CHECK ("status" IN ('rewriting', 'finished', 'failed', 'canceled')), CONSTRAINT "pk_pull_request_rewrites_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_pull_request_rewrites_workspace_id_month" ON "pull_request_rewrites" ("workspace_id", "month") `);
        await queryRunner.query(`CREATE INDEX "idx_pull_request_rewrites_unsettled" ON "pull_request_rewrites" ("workspace_id", "created_at") WHERE "settled_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "pull_request_rewrites" ADD CONSTRAINT "fk_pull_request_rewrites_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "pull_request_rewrites" DROP CONSTRAINT "fk_pull_request_rewrites_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_pull_request_rewrites_unsettled"`);
        await queryRunner.query(`DROP INDEX "public"."idx_pull_request_rewrites_workspace_id_month"`);
        await queryRunner.query(`DROP TABLE "pull_request_rewrites"`);
        await queryRunner.query(`ALTER TABLE "github_pull_bodies" DROP CONSTRAINT "fk_github_pull_bodies_mount_id"`);
        await queryRunner.query(`DROP TABLE "github_pull_bodies"`);
        await queryRunner.query(`ALTER TABLE "github_review_drafts" DROP CONSTRAINT "fk_github_review_drafts_mount_id"`);
        await queryRunner.query(`ALTER TABLE "github_review_drafts" DROP CONSTRAINT "fk_github_review_drafts_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_github_review_drafts_user_id_mount_id_pr_number"`);
        await queryRunner.query(`DROP TABLE "github_review_drafts"`);
        await queryRunner.query(`ALTER TABLE "github_posted_comments" DROP CONSTRAINT "fk_github_posted_comments_mount_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_github_posted_comments_github_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_github_posted_comments_mount_id_pr_number"`);
        await queryRunner.query(`DROP TABLE "github_posted_comments"`);
    }
}
