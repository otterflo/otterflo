import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The OAuth server for agents (contracts/agents-anywhere.md, "Signing agents in"): Better Auth's JWT
 * plugin (`jwks`) and OAuth provider tables, with snake_case names (agent-connections/lib/oauth-options.ts),
 * and Otterflo's `agent_clients` (made by the desktop app) and `agent_connections` (one sign-in of one
 * agent for one person in one workspace). Connections go with their membership and their client, and
 * their consents and tokens go with them (`reference_id`). The workspaces' resource rows are added at
 * start and with each new workspace (agent-connections/services/oauth-resources.service.ts).
 */
export class AgentConnections1795913602561 implements MigrationInterface {
    name = 'AgentConnections1795913602561'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "jwks" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "public_key" text NOT NULL, "private_key" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE, "alg" text, "crv" text, CONSTRAINT "pk_jwks_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "oauth_clients" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "client_id" text NOT NULL, "client_secret" text, "client_discovery_id" text, "disabled" boolean, "skip_consent" boolean, "enable_end_session" boolean, "subject_type" text, "scopes" jsonb, "client_credentials_scopes" jsonb, "user_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE, "updated_at" TIMESTAMP WITH TIME ZONE, "name" text, "uri" text, "icon" text, "contacts" jsonb, "tos" text, "policy" text, "software_id" text, "software_version" text, "software_statement" text, "redirect_uris" jsonb NOT NULL, "post_logout_redirect_uris" jsonb, "backchannel_logout_uri" text, "backchannel_logout_session_required" boolean, "token_endpoint_auth_method" text, "application_type" text, "jwks" text, "jwks_uri" text, "grant_types" jsonb, "response_types" jsonb, "require_pkce" boolean, "dpop_bound_access_tokens" boolean, "reference_id" text, "metadata" jsonb, CONSTRAINT "uq_oauth_clients_client_id" UNIQUE ("client_id"), CONSTRAINT "pk_oauth_clients_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_oauth_clients_user_id" ON "oauth_clients"  ("user_id") `);
        await queryRunner.query(`CREATE TABLE "agent_connections" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "client_id" text NOT NULL, "agent" text, "agent_name" text NOT NULL, "device" text, "client_kind" text NOT NULL, "client_host" text, "mode" text NOT NULL DEFAULT 'ask_before_changes', "pending_session_id" uuid, "pending_until" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "last_used_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "uq_agent_connections_client_id_user_id_workspace_id" UNIQUE ("user_id", "workspace_id", "client_id"), CONSTRAINT "chk_agent_connections_client_kind_in_app_metadata_registered" CHECK ("client_kind" IN ('app', 'metadata', 'registered')), CONSTRAINT "chk_ag_co_mode_in_ask_before_changes_accept_edits_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'full_access')), CONSTRAINT "pk_agent_connections_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_agent_connections_user_id" ON "agent_connections"  ("user_id") `);
        await queryRunner.query(`CREATE INDEX "idx_agent_connections_client_id" ON "agent_connections"  ("client_id") `);
        await queryRunner.query(`CREATE INDEX "idx_agent_connections_pending_session_id" ON "agent_connections"  ("pending_session_id") `);
        await queryRunner.query(`CREATE TABLE "oauth_refresh_tokens" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "token" text NOT NULL, "client_id" text NOT NULL, "session_id" uuid, "user_id" uuid NOT NULL, "reference_id" uuid, "authorization_code_id" text, "resources" jsonb, "requested_user_info_claims" jsonb, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "revoked" TIMESTAMP WITH TIME ZONE, "rotated_at" TIMESTAMP WITH TIME ZONE, "rotation_replay_response" text, "rotation_replay_expires_at" TIMESTAMP WITH TIME ZONE, "auth_time" TIMESTAMP WITH TIME ZONE, "confirmation" jsonb, "scopes" jsonb NOT NULL, CONSTRAINT "uq_oauth_refresh_tokens_token" UNIQUE ("token"), CONSTRAINT "pk_oauth_refresh_tokens_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_oauth_refresh_tokens_client_id" ON "oauth_refresh_tokens"  ("client_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_refresh_tokens_session_id" ON "oauth_refresh_tokens"  ("session_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_refresh_tokens_user_id" ON "oauth_refresh_tokens"  ("user_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_refresh_tokens_reference_id" ON "oauth_refresh_tokens"  ("reference_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_refresh_tokens_authorization_code_id" ON "oauth_refresh_tokens"  ("authorization_code_id") `);
        await queryRunner.query(`CREATE TABLE "oauth_access_tokens" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "token" text NOT NULL, "client_id" text NOT NULL, "session_id" uuid, "user_id" uuid, "reference_id" uuid, "authorization_code_id" text, "resources" jsonb, "requested_user_info_claims" jsonb, "refresh_id" uuid, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "revoked" TIMESTAMP WITH TIME ZONE, "confirmation" jsonb, "scopes" jsonb NOT NULL, CONSTRAINT "uq_oauth_access_tokens_token" UNIQUE ("token"), CONSTRAINT "pk_oauth_access_tokens_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_oauth_access_tokens_client_id" ON "oauth_access_tokens"  ("client_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_access_tokens_session_id" ON "oauth_access_tokens"  ("session_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_access_tokens_user_id" ON "oauth_access_tokens"  ("user_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_access_tokens_reference_id" ON "oauth_access_tokens"  ("reference_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_access_tokens_authorization_code_id" ON "oauth_access_tokens"  ("authorization_code_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_access_tokens_refresh_id" ON "oauth_access_tokens"  ("refresh_id") `);
        await queryRunner.query(`CREATE TABLE "oauth_client_assertions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "pk_oauth_client_assertions_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "oauth_consents" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "client_id" text NOT NULL, "user_id" uuid, "reference_id" uuid, "resources" jsonb, "requested_user_info_claims" jsonb, "scopes" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "pk_oauth_consents_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_oauth_consents_client_id" ON "oauth_consents"  ("client_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_consents_user_id" ON "oauth_consents"  ("user_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_consents_reference_id" ON "oauth_consents"  ("reference_id") `);
        await queryRunner.query(`CREATE TABLE "oauth_resources" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "identifier" text NOT NULL, "name" text NOT NULL, "access_token_ttl" integer, "refresh_token_ttl" integer, "signing_algorithm" text, "signing_key_id" text, "allowed_scopes" jsonb, "custom_claims" jsonb, "dpop_bound_access_tokens_required" boolean, "disabled" boolean, "created_at" TIMESTAMP WITH TIME ZONE, "updated_at" TIMESTAMP WITH TIME ZONE, "policy_version" integer, "metadata" jsonb, CONSTRAINT "uq_oauth_resources_identifier" UNIQUE ("identifier"), CONSTRAINT "pk_oauth_resources_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "oauth_client_resources" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "client_id" text NOT NULL, "resource_id" text NOT NULL, "metadata" jsonb, "created_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "pk_oauth_client_resources_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_oauth_client_resources_client_id" ON "oauth_client_resources"  ("client_id") `);
        await queryRunner.query(`CREATE INDEX "idx_oauth_client_resources_resource_id" ON "oauth_client_resources"  ("resource_id") `);
        await queryRunner.query(`CREATE TABLE "agent_clients" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "client_id" text NOT NULL, "agent" text NOT NULL, "device" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_agent_clients_client_id" UNIQUE ("client_id"), CONSTRAINT "uq_agent_clients_agent_device_user_id_workspace_id" UNIQUE ("user_id", "workspace_id", "agent", "device"), CONSTRAINT "pk_agent_clients_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_agent_clients_user_id" ON "agent_clients"  ("user_id") `);
        await queryRunner.query(`ALTER TABLE "oauth_clients" ADD CONSTRAINT "fk_oauth_clients_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "agent_connections" ADD CONSTRAINT "fk_agent_connections_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "agent_connections" ADD CONSTRAINT "fk_agent_connections_client_id" FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_refresh_tokens" ADD CONSTRAINT "fk_oauth_refresh_tokens_client_id" FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_refresh_tokens" ADD CONSTRAINT "fk_oauth_refresh_tokens_session_id" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_refresh_tokens" ADD CONSTRAINT "fk_oauth_refresh_tokens_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_refresh_tokens" ADD CONSTRAINT "fk_oauth_refresh_tokens_reference_id" FOREIGN KEY ("reference_id") REFERENCES "agent_connections"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "fk_oauth_access_tokens_client_id" FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "fk_oauth_access_tokens_session_id" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "fk_oauth_access_tokens_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "fk_oauth_access_tokens_reference_id" FOREIGN KEY ("reference_id") REFERENCES "agent_connections"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "fk_oauth_access_tokens_refresh_id" FOREIGN KEY ("refresh_id") REFERENCES "oauth_refresh_tokens"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_consents" ADD CONSTRAINT "fk_oauth_consents_client_id" FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_consents" ADD CONSTRAINT "fk_oauth_consents_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_consents" ADD CONSTRAINT "fk_oauth_consents_reference_id" FOREIGN KEY ("reference_id") REFERENCES "agent_connections"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_client_resources" ADD CONSTRAINT "fk_oauth_client_resources_client_id" FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "oauth_client_resources" ADD CONSTRAINT "fk_oauth_client_resources_resource_id" FOREIGN KEY ("resource_id") REFERENCES "oauth_resources"("identifier") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "agent_clients" ADD CONSTRAINT "fk_agent_clients_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "agent_clients" ADD CONSTRAINT "fk_agent_clients_client_id" FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "agent_clients" DROP CONSTRAINT "fk_agent_clients_client_id"`);
        await queryRunner.query(`ALTER TABLE "agent_clients" DROP CONSTRAINT "fk_agent_clients_user_id_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_client_resources" DROP CONSTRAINT "fk_oauth_client_resources_resource_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_client_resources" DROP CONSTRAINT "fk_oauth_client_resources_client_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_consents" DROP CONSTRAINT "fk_oauth_consents_reference_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_consents" DROP CONSTRAINT "fk_oauth_consents_user_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_consents" DROP CONSTRAINT "fk_oauth_consents_client_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" DROP CONSTRAINT "fk_oauth_access_tokens_refresh_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" DROP CONSTRAINT "fk_oauth_access_tokens_reference_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" DROP CONSTRAINT "fk_oauth_access_tokens_user_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" DROP CONSTRAINT "fk_oauth_access_tokens_session_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_access_tokens" DROP CONSTRAINT "fk_oauth_access_tokens_client_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_refresh_tokens" DROP CONSTRAINT "fk_oauth_refresh_tokens_reference_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_refresh_tokens" DROP CONSTRAINT "fk_oauth_refresh_tokens_user_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_refresh_tokens" DROP CONSTRAINT "fk_oauth_refresh_tokens_session_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_refresh_tokens" DROP CONSTRAINT "fk_oauth_refresh_tokens_client_id"`);
        await queryRunner.query(`ALTER TABLE "agent_connections" DROP CONSTRAINT "fk_agent_connections_client_id"`);
        await queryRunner.query(`ALTER TABLE "agent_connections" DROP CONSTRAINT "fk_agent_connections_user_id_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "oauth_clients" DROP CONSTRAINT "fk_oauth_clients_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_agent_clients_user_id"`);
        await queryRunner.query(`DROP TABLE "agent_clients"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_client_resources_resource_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_client_resources_client_id"`);
        await queryRunner.query(`DROP TABLE "oauth_client_resources"`);
        await queryRunner.query(`DROP TABLE "oauth_resources"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_consents_reference_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_consents_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_consents_client_id"`);
        await queryRunner.query(`DROP TABLE "oauth_consents"`);
        await queryRunner.query(`DROP TABLE "oauth_client_assertions"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_access_tokens_refresh_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_access_tokens_authorization_code_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_access_tokens_reference_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_access_tokens_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_access_tokens_session_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_access_tokens_client_id"`);
        await queryRunner.query(`DROP TABLE "oauth_access_tokens"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_refresh_tokens_authorization_code_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_refresh_tokens_reference_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_refresh_tokens_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_refresh_tokens_session_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_refresh_tokens_client_id"`);
        await queryRunner.query(`DROP TABLE "oauth_refresh_tokens"`);
        await queryRunner.query(`DROP INDEX "public"."idx_agent_connections_pending_session_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_agent_connections_client_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_agent_connections_user_id"`);
        await queryRunner.query(`DROP TABLE "agent_connections"`);
        await queryRunner.query(`DROP INDEX "public"."idx_oauth_clients_user_id"`);
        await queryRunner.query(`DROP TABLE "oauth_clients"`);
        await queryRunner.query(`DROP TABLE "jwks"`);
    }

}
