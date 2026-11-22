import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialSchema1795302863287 implements MigrationInterface {
    name = 'InitialSchema1795302863287'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "activity" ("workspace_id" uuid NOT NULL, "seq" bigint NOT NULL, "event" jsonb NOT NULL, "received_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_activity_seq_workspace_id" PRIMARY KEY ("workspace_id", "seq"))`);
        await queryRunner.query(`CREATE TABLE "users" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "name" text NOT NULL, "email" text NOT NULL, "email_verified" boolean NOT NULL DEFAULT false, "image" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_users_email" UNIQUE ("email"), CONSTRAINT "pk_users_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "api_keys" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "config_id" text NOT NULL DEFAULT 'default', "name" text, "start" text, "prefix" text, "key" text NOT NULL, "refill_interval" integer, "refill_amount" integer, "last_refill_at" TIMESTAMP WITH TIME ZONE, "enabled" boolean DEFAULT true, "rate_limit_enabled" boolean DEFAULT true, "rate_limit_time_window" integer, "rate_limit_max" integer, "request_count" integer DEFAULT '0', "remaining" integer, "last_request" TIMESTAMP WITH TIME ZONE, "expires_at" TIMESTAMP WITH TIME ZONE, "permissions" text, "metadata" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "reference_id" uuid NOT NULL, CONSTRAINT "pk_api_keys_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_api_keys_config_id" ON "api_keys"  ("config_id") `);
        await queryRunner.query(`CREATE INDEX "idx_api_keys_key" ON "api_keys"  ("key") `);
        await queryRunner.query(`CREATE INDEX "idx_api_keys_reference_id" ON "api_keys"  ("reference_id") `);
        await queryRunner.query(`CREATE TABLE "accounts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "account_id" text NOT NULL, "provider_id" text NOT NULL, "access_token" text, "refresh_token" text, "id_token" text, "access_token_expires_at" TIMESTAMP WITH TIME ZONE, "refresh_token_expires_at" TIMESTAMP WITH TIME ZONE, "scope" text, "password" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "user_id" uuid NOT NULL, CONSTRAINT "pk_accounts_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_accounts_user_id" ON "accounts"  ("user_id") `);
        await queryRunner.query(`CREATE TABLE "sessions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "token" text NOT NULL, "ip_address" text, "user_agent" text, "active_workspace_id" uuid, "active_team_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "user_id" uuid NOT NULL, CONSTRAINT "uq_sessions_token" UNIQUE ("token"), CONSTRAINT "pk_sessions_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_sessions_user_id" ON "sessions"  ("user_id") `);
        await queryRunner.query(`CREATE TABLE "verifications" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "identifier" text NOT NULL, "value" text NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_verifications_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_verifications_identifier" ON "verifications"  ("identifier") `);
        await queryRunner.query(`CREATE TABLE "workspaces" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "name" text NOT NULL, "slug" text NOT NULL, "logo" text, "metadata" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_workspaces_slug" UNIQUE ("slug"), CONSTRAINT "pk_workspaces_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "chats" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "title" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workspace_id" uuid NOT NULL, "created_by" uuid NOT NULL, CONSTRAINT "pk_chats_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_chats_created_by_updated_at_workspace_id" ON "chats"  ("workspace_id", "created_by", "updated_at") `);
        await queryRunner.query(`CREATE TABLE "chat_messages" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "role" text NOT NULL, "content" text NOT NULL, "attachments" jsonb NOT NULL DEFAULT '[]', "author_name" text NOT NULL, "author_agent" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "chat_id" uuid NOT NULL, "author_user_id" uuid, CONSTRAINT "chk_chat_messages_role_in_user_assistant_tool" CHECK ("role" IN ('user', 'assistant', 'tool')), CONSTRAINT "pk_chat_messages_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_chat_messages_chat_id_created_at" ON "chat_messages"  ("chat_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "teams" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "name" text NOT NULL, "member_count" integer NOT NULL DEFAULT '0', "color" text NOT NULL DEFAULT 'indigo', "root_id" uuid NOT NULL, "is_general" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workspace_id" uuid NOT NULL, CONSTRAINT "uq_teams_root_id" UNIQUE ("root_id"), CONSTRAINT "chk_teams_color_in_indigo_violet_magenta_red_orange_saffron" CHECK ("color" IN ('indigo', 'violet', 'magenta', 'red', 'orange', 'saffron')), CONSTRAINT "pk_teams_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_teams_workspace_id" ON "teams"  ("workspace_id") `);
        // Not expressible as entity decorators (declared with synchronize: false in team.entity.ts):
        // team names are folder names, unique in a workspace regardless of case, and there is
        // one General team per workspace.
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_teams_workspace_id_lower_name" ON "teams" ("workspace_id", lower("name"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_teams_workspace_id_general" ON "teams" ("workspace_id") WHERE "is_general"`);
        await queryRunner.query(`CREATE TABLE "team_members" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "membership_key" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "team_id" uuid NOT NULL, "user_id" uuid NOT NULL, CONSTRAINT "uq_team_members_membership_key" UNIQUE ("membership_key"), CONSTRAINT "uq_team_members_team_id_user_id" UNIQUE ("team_id", "user_id"), CONSTRAINT "pk_team_members_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_team_members_team_id" ON "team_members"  ("team_id") `);
        await queryRunner.query(`CREATE INDEX "idx_team_members_user_id" ON "team_members"  ("user_id") `);
        await queryRunner.query(`CREATE TABLE "signing_key" ("id" text NOT NULL, "algorithm" text NOT NULL DEFAULT 'EdDSA', "public_key" jsonb NOT NULL, "private_key" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "retired_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "pk_signing_key_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "workspace_invitations" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "email" text NOT NULL, "role" text, "status" text NOT NULL DEFAULT 'pending', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workspace_id" uuid NOT NULL, "team_id" text, "inviter_id" uuid NOT NULL, CONSTRAINT "pk_workspace_invitations_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_workspace_invitations_email" ON "workspace_invitations"  ("email") `);
        await queryRunner.query(`CREATE INDEX "idx_workspace_invitations_workspace_id" ON "workspace_invitations"  ("workspace_id") `);
        await queryRunner.query(`CREATE TABLE "workspace_members" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "role" text NOT NULL DEFAULT 'member', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, CONSTRAINT "uq_workspace_members_user_id_workspace_id" UNIQUE ("workspace_id", "user_id"), CONSTRAINT "pk_workspace_members_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_workspace_members_workspace_id" ON "workspace_members"  ("workspace_id") `);
        await queryRunner.query(`CREATE INDEX "idx_workspace_members_user_id" ON "workspace_members"  ("user_id") `);
        await queryRunner.query(`ALTER TABLE "api_keys" ADD CONSTRAINT "fk_api_keys_reference_id" FOREIGN KEY ("reference_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "accounts" ADD CONSTRAINT "fk_accounts_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "sessions" ADD CONSTRAINT "fk_sessions_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chats" ADD CONSTRAINT "fk_chats_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chats" ADD CONSTRAINT "fk_chats_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD CONSTRAINT "fk_chat_messages_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD CONSTRAINT "fk_chat_messages_author_user_id" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "teams" ADD CONSTRAINT "fk_teams_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "team_members" ADD CONSTRAINT "fk_team_members_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "team_members" ADD CONSTRAINT "fk_team_members_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_invitations" ADD CONSTRAINT "fk_workspace_invitations_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_invitations" ADD CONSTRAINT "fk_workspace_invitations_inviter_id" FOREIGN KEY ("inviter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_members" ADD CONSTRAINT "fk_workspace_members_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_members" ADD CONSTRAINT "fk_workspace_members_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "workspace_members" DROP CONSTRAINT "fk_workspace_members_user_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_members" DROP CONSTRAINT "fk_workspace_members_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_invitations" DROP CONSTRAINT "fk_workspace_invitations_inviter_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_invitations" DROP CONSTRAINT "fk_workspace_invitations_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "team_members" DROP CONSTRAINT "fk_team_members_user_id"`);
        await queryRunner.query(`ALTER TABLE "team_members" DROP CONSTRAINT "fk_team_members_team_id"`);
        await queryRunner.query(`ALTER TABLE "teams" DROP CONSTRAINT "fk_teams_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP CONSTRAINT "fk_chat_messages_author_user_id"`);
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP CONSTRAINT "fk_chat_messages_chat_id"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP CONSTRAINT "fk_chats_created_by"`);
        await queryRunner.query(`ALTER TABLE "chats" DROP CONSTRAINT "fk_chats_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "sessions" DROP CONSTRAINT "fk_sessions_user_id"`);
        await queryRunner.query(`ALTER TABLE "accounts" DROP CONSTRAINT "fk_accounts_user_id"`);
        await queryRunner.query(`ALTER TABLE "api_keys" DROP CONSTRAINT "fk_api_keys_reference_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_members_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_members_workspace_id"`);
        await queryRunner.query(`DROP TABLE "workspace_members"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_invitations_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_invitations_email"`);
        await queryRunner.query(`DROP TABLE "workspace_invitations"`);
        await queryRunner.query(`DROP TABLE "signing_key"`);
        await queryRunner.query(`DROP INDEX "public"."idx_team_members_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_team_members_team_id"`);
        await queryRunner.query(`DROP TABLE "team_members"`);
        await queryRunner.query(`DROP INDEX "public"."uq_teams_workspace_id_general"`);
        await queryRunner.query(`DROP INDEX "public"."uq_teams_workspace_id_lower_name"`);
        await queryRunner.query(`DROP INDEX "public"."idx_teams_workspace_id"`);
        await queryRunner.query(`DROP TABLE "teams"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_messages_chat_id_created_at"`);
        await queryRunner.query(`DROP TABLE "chat_messages"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chats_created_by_updated_at_workspace_id"`);
        await queryRunner.query(`DROP TABLE "chats"`);
        await queryRunner.query(`DROP TABLE "workspaces"`);
        await queryRunner.query(`DROP INDEX "public"."idx_verifications_identifier"`);
        await queryRunner.query(`DROP TABLE "verifications"`);
        await queryRunner.query(`DROP INDEX "public"."idx_sessions_user_id"`);
        await queryRunner.query(`DROP TABLE "sessions"`);
        await queryRunner.query(`DROP INDEX "public"."idx_accounts_user_id"`);
        await queryRunner.query(`DROP TABLE "accounts"`);
        await queryRunner.query(`DROP INDEX "public"."idx_api_keys_reference_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_api_keys_key"`);
        await queryRunner.query(`DROP INDEX "public"."idx_api_keys_config_id"`);
        await queryRunner.query(`DROP TABLE "api_keys"`);
        await queryRunner.query(`DROP TABLE "users"`);
        await queryRunner.query(`DROP TABLE "activity"`);
    }

}
