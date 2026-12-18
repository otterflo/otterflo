import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * People's own GitHub accounts (contracts/github-accounts.md, "What is stored"): one link per
 * person per provider, one person per GitHub account per provider. The tokens are sealed with the
 * keyring (`github-user-token`) under `direct` and `fake`; under `cloud` they stay at Otterflo Cloud.
 */
export class GithubPersonLinks1796630000000 implements MigrationInterface {
    name = 'GithubPersonLinks1796630000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "github_person_links" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "provider" text NOT NULL, "github_user_id" text NOT NULL, "login" text NOT NULL, "name" text, "avatar_url" text, "cloud_connection_id" text, "access_token_sealed" text, "refresh_token_sealed" text, "access_expires_at" TIMESTAMP WITH TIME ZONE, "refresh_expires_at" TIMESTAMP WITH TIME ZONE, "status" text NOT NULL DEFAULT 'active', "status_reason" text, "connected_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "refreshed_at" TIMESTAMP WITH TIME ZONE, "last_used_at" TIMESTAMP WITH TIME ZONE, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "ck_github_person_links_provider" CHECK ("provider" IN ('direct', 'cloud', 'fake')), CONSTRAINT "ck_github_person_links_status" CHECK ("status" IN ('active', 'needs_reconnect')), CONSTRAINT "ck_github_person_links_status_reason" CHECK ("status_reason" IS NULL OR "status_reason" IN ('revoked', 'expired', 'refresh_failed')), CONSTRAINT "uq_github_person_links_provider_user_id" UNIQUE ("user_id", "provider"), CONSTRAINT "uq_github_person_links_github_user_id_provider" UNIQUE ("github_user_id", "provider"), CONSTRAINT "pk_github_person_links_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_github_person_links_cloud_connection_id" ON "github_person_links" ("cloud_connection_id")`);
        await queryRunner.query(`ALTER TABLE "github_person_links" ADD CONSTRAINT "fk_github_person_links_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "github_person_links" DROP CONSTRAINT "fk_github_person_links_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_github_person_links_cloud_connection_id"`);
        await queryRunner.query(`DROP TABLE "github_person_links"`);
    }
}
