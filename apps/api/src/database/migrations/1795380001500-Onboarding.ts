import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Onboarding (contracts/onboarding.md): `onboarding_lookups` (one per company lookup, its findings
 * in `company_profiles`, the day-long cache per domain), `workspace_onboarding` (one per workspace),
 * `workspace_branding` (the avatar and colours), and domain join: `workspace_domain_join` (each
 * workspace's join domain and switch) and `workspace_domain_joins` (every join).
 */
export class Onboarding1795380001500 implements MigrationInterface {
    name = 'Onboarding1795380001500'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "onboarding_lookups" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "email" text NOT NULL, "user_id" uuid, "client_ip" text, "domain" text, "website" text, "personal" boolean NOT NULL DEFAULT false, "status" text NOT NULL, "checks" jsonb NOT NULL DEFAULT '{}', "pages_read" integer NOT NULL DEFAULT 0, "cached" boolean NOT NULL DEFAULT false, "error" jsonb, "workspace_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_onboarding_lookups_status" CHECK ("status" IN ('needs_website', 'running', 'done', 'failed')), CONSTRAINT "pk_onboarding_lookups_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_onboarding_lookups_created_at_email" ON "onboarding_lookups" ("email", "created_at") `);
        await queryRunner.query(`CREATE INDEX "idx_onboarding_lookups_created_at_user_id" ON "onboarding_lookups" ("user_id", "created_at") `);
        await queryRunner.query(`CREATE INDEX "idx_onboarding_lookups_domain" ON "onboarding_lookups" ("domain") `);
        await queryRunner.query(`ALTER TABLE "onboarding_lookups" ADD CONSTRAINT "fk_onboarding_lookups_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "onboarding_lookups" ADD CONSTRAINT "fk_onboarding_lookups_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "company_profiles" ("domain" text NOT NULL, "website" text NOT NULL, "findings" jsonb NOT NULL, "pages" jsonb NOT NULL DEFAULT '[]', "logo" bytea, "logo_media_type" text, "fetched_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "pk_company_profiles_domain" PRIMARY KEY ("domain"))`);

        await queryRunner.query(`CREATE TABLE "workspace_onboarding" ("workspace_id" uuid NOT NULL, "started_by" uuid, "lookup_id" uuid, "step" text NOT NULL, "steps" jsonb NOT NULL, "company" jsonb NOT NULL, "pages" jsonb NOT NULL DEFAULT '[]', "choices" jsonb NOT NULL DEFAULT '{}', "knowledge_run_id" uuid, "knowledge_chat_id" uuid, "first_run_id" uuid, "first_chat_id" uuid, "first_result_skipped" boolean NOT NULL DEFAULT false, "signed_up_at" TIMESTAMP WITH TIME ZONE NOT NULL, "first_answer_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "rel_workspace_onboarding_workspace_id" UNIQUE ("workspace_id"), CONSTRAINT "pk_workspace_onboarding_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" ADD CONSTRAINT "fk_workspace_onboarding_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" ADD CONSTRAINT "fk_workspace_onboarding_started_by" FOREIGN KEY ("started_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" ADD CONSTRAINT "fk_workspace_onboarding_lookup_id" FOREIGN KEY ("lookup_id") REFERENCES "onboarding_lookups"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" ADD CONSTRAINT "fk_workspace_onboarding_knowledge_run_id" FOREIGN KEY ("knowledge_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" ADD CONSTRAINT "fk_workspace_onboarding_first_run_id" FOREIGN KEY ("first_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "workspace_branding" ("workspace_id" uuid NOT NULL, "avatar_node_id" uuid, "avatar_media_type" text, "colors" jsonb NOT NULL DEFAULT '[]', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "rel_workspace_branding_workspace_id" UNIQUE ("workspace_id"), CONSTRAINT "pk_workspace_branding_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`ALTER TABLE "workspace_branding" ADD CONSTRAINT "fk_workspace_branding_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "workspace_domain_join" ("workspace_id" uuid NOT NULL, "domain" text NOT NULL, "enabled" boolean NOT NULL DEFAULT false, "enabled_by" uuid, "enabled_at" TIMESTAMP WITH TIME ZONE, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "rel_workspace_domain_join_workspace_id" UNIQUE ("workspace_id"), CONSTRAINT "pk_workspace_domain_join_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_workspace_domain_join_domain_enabled" ON "workspace_domain_join" ("domain") WHERE "enabled"`);
        await queryRunner.query(`ALTER TABLE "workspace_domain_join" ADD CONSTRAINT "fk_workspace_domain_join_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_domain_join" ADD CONSTRAINT "fk_workspace_domain_join_enabled_by" FOREIGN KEY ("enabled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "workspace_domain_joins" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "domain" text NOT NULL, "joined_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_workspace_domain_joins_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_workspace_domain_joins_workspace_id" ON "workspace_domain_joins" ("workspace_id") `);
        await queryRunner.query(`ALTER TABLE "workspace_domain_joins" ADD CONSTRAINT "fk_workspace_domain_joins_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_domain_joins" ADD CONSTRAINT "fk_workspace_domain_joins_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "workspace_domain_joins" DROP CONSTRAINT "fk_workspace_domain_joins_user_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_domain_joins" DROP CONSTRAINT "fk_workspace_domain_joins_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_domain_joins_workspace_id"`);
        await queryRunner.query(`DROP TABLE "workspace_domain_joins"`);
        await queryRunner.query(`ALTER TABLE "workspace_domain_join" DROP CONSTRAINT "fk_workspace_domain_join_enabled_by"`);
        await queryRunner.query(`ALTER TABLE "workspace_domain_join" DROP CONSTRAINT "fk_workspace_domain_join_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_domain_join_domain_enabled"`);
        await queryRunner.query(`DROP TABLE "workspace_domain_join"`);
        await queryRunner.query(`ALTER TABLE "workspace_branding" DROP CONSTRAINT "fk_workspace_branding_workspace_id"`);
        await queryRunner.query(`DROP TABLE "workspace_branding"`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" DROP CONSTRAINT "fk_workspace_onboarding_first_run_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" DROP CONSTRAINT "fk_workspace_onboarding_knowledge_run_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" DROP CONSTRAINT "fk_workspace_onboarding_lookup_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" DROP CONSTRAINT "fk_workspace_onboarding_started_by"`);
        await queryRunner.query(`ALTER TABLE "workspace_onboarding" DROP CONSTRAINT "fk_workspace_onboarding_workspace_id"`);
        await queryRunner.query(`DROP TABLE "workspace_onboarding"`);
        await queryRunner.query(`DROP TABLE "company_profiles"`);
        await queryRunner.query(`ALTER TABLE "onboarding_lookups" DROP CONSTRAINT "fk_onboarding_lookups_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "onboarding_lookups" DROP CONSTRAINT "fk_onboarding_lookups_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_onboarding_lookups_domain"`);
        await queryRunner.query(`DROP INDEX "public"."idx_onboarding_lookups_created_at_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_onboarding_lookups_created_at_email"`);
        await queryRunner.query(`DROP TABLE "onboarding_lookups"`);
    }

}
