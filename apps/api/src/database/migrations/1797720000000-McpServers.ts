import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Custom plugins: remote MCP servers a workspace adds by their address (contracts: custom plugins).
 * - `mcp_servers`: the server, how it signs in (`oauth` keeps its discovered metadata and Otterflo's
 *   registration, never a secret; a client secret, if the server handed one out, is sealed in
 *   `oauth_client_secret_sealed`), who uses it, and whether an owner or admin approved it.
 * - `mcp_server_access`: the team folders that use a shared or each-person server.
 * - `mcp_server_connections`: the workspace's one connection (shared) or each person's, with their
 *   credentials sealed, and the tools each one lists (`tools`, for `seen_by`).
 * - `mcp_server_tools`: what the server lists, fingerprinted, with each tool's review state and rule.
 * - `mcp_server_sign_ins`: sign-ins under way (state, sealed PKCE verifier) to an added server.
 * - `plugin_calls.mcp_server_id`: an agent's call of a custom plugin's tool, in the actions log.
 */
export class McpServers1797720000000 implements MigrationInterface {
    name = 'McpServers1797720000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "mcp_servers" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "name" text NOT NULL, "url" text NOT NULL, "auth" text NOT NULL, "key_header" text, "sharing" text NOT NULL, "owner_user_id" uuid, "status" text NOT NULL DEFAULT 'active', "oauth" jsonb, "oauth_client_secret_sealed" text, "created_by" uuid, "updated_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "tools_refreshed_at" TIMESTAMP WITH TIME ZONE, "decided_by" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_mcp_servers_auth" CHECK ("auth" IN ('none', 'key', 'oauth')), CONSTRAINT "chk_mcp_servers_sharing" CHECK ("sharing" IN ('shared', 'each_person', 'only_me')), CONSTRAINT "chk_mcp_servers_status" CHECK ("status" IN ('pending_approval', 'active', 'declined')), CONSTRAINT "chk_mcp_servers_owner" CHECK (("sharing" = 'only_me') = ("owner_user_id" IS NOT NULL)), CONSTRAINT "chk_mcp_servers_name" CHECK (char_length("name") BETWEEN 1 AND 60), CONSTRAINT "pk_mcp_servers_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_mcp_servers_name" ON "mcp_servers" ("workspace_id", lower("name"))`);
        await queryRunner.query(`ALTER TABLE "mcp_servers" ADD CONSTRAINT "fk_mcp_servers_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_servers" ADD CONSTRAINT "fk_mcp_servers_owner_user_id" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_servers" ADD CONSTRAINT "fk_mcp_servers_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_servers" ADD CONSTRAINT "fk_mcp_servers_updated_by" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_servers" ADD CONSTRAINT "fk_mcp_servers_decided_by" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "mcp_server_access" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "server_id" uuid NOT NULL, "team_id" uuid NOT NULL, "subpath" text, CONSTRAINT "pk_mcp_server_access_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_mcp_server_access_entry" ON "mcp_server_access" ("server_id", "team_id", (lower(COALESCE("subpath", ''))))`);
        await queryRunner.query(`CREATE INDEX "idx_mcp_server_access_team_id" ON "mcp_server_access" ("team_id")`);
        await queryRunner.query(`ALTER TABLE "mcp_server_access" ADD CONSTRAINT "fk_mcp_server_access_server_id" FOREIGN KEY ("server_id") REFERENCES "mcp_servers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_server_access" ADD CONSTRAINT "fk_mcp_server_access_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "mcp_server_connections" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "server_id" uuid NOT NULL, "owner_kind" text NOT NULL, "user_id" uuid, "credentials_sealed" text NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE, "status" text NOT NULL DEFAULT 'connected', "status_message" text, "handle" text, "tools" text array NOT NULL DEFAULT '{}', "tools_refreshed_at" TIMESTAMP WITH TIME ZONE, "connected_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_mcp_server_connections_owner_kind" CHECK ("owner_kind" IN ('workspace', 'person')), CONSTRAINT "chk_mcp_server_connections_status" CHECK ("status" IN ('connected', 'needs_reconnect')), CONSTRAINT "chk_mcp_server_connections_owner" CHECK (("owner_kind" = 'person') = ("user_id" IS NOT NULL)), CONSTRAINT "pk_mcp_server_connections_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_mcp_server_connections_workspace" ON "mcp_server_connections" ("server_id") WHERE "owner_kind" = 'workspace'`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_mcp_server_connections_person" ON "mcp_server_connections" ("server_id", "user_id") WHERE "owner_kind" = 'person'`);
        await queryRunner.query(`CREATE INDEX "idx_mcp_server_connections_user_id" ON "mcp_server_connections" ("user_id") WHERE "user_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "mcp_server_connections" ADD CONSTRAINT "fk_mcp_server_connections_server_id" FOREIGN KEY ("server_id") REFERENCES "mcp_servers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_server_connections" ADD CONSTRAINT "fk_mcp_server_connections_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_server_connections" ADD CONSTRAINT "fk_mcp_server_connections_connected_by" FOREIGN KEY ("connected_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "mcp_server_tools" ("server_id" uuid NOT NULL, "name" text NOT NULL, "title" text, "description" text NOT NULL DEFAULT '', "input_schema" jsonb NOT NULL DEFAULT '{}', "annotations" jsonb NOT NULL DEFAULT '{}', "hash" text NOT NULL, "state" text NOT NULL, "seen_by" text NOT NULL DEFAULT 'all', "rule" text, "warning" text, "first_seen_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "changed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "reviewed_by" uuid, "reviewed_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_mcp_server_tools_state" CHECK ("state" IN ('active', 'pending_new', 'pending_changed', 'suspicious')), CONSTRAINT "chk_mcp_server_tools_seen_by" CHECK ("seen_by" IN ('all', 'some')), CONSTRAINT "chk_mcp_server_tools_rule" CHECK ("rule" IS NULL OR "rule" IN ('allowed', 'needs_approval', 'ask', 'off')), CONSTRAINT "pk_mcp_server_tools_server_id_name" PRIMARY KEY ("server_id", "name"))`);
        await queryRunner.query(`ALTER TABLE "mcp_server_tools" ADD CONSTRAINT "fk_mcp_server_tools_server_id" FOREIGN KEY ("server_id") REFERENCES "mcp_servers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_server_tools" ADD CONSTRAINT "fk_mcp_server_tools_reviewed_by" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "mcp_server_sign_ins" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "state" text NOT NULL, "workspace_id" uuid NOT NULL, "server_id" uuid NOT NULL, "url" text NOT NULL, "user_id" uuid NOT NULL, "owner_kind" text NOT NULL, "oauth" jsonb NOT NULL, "client_secret_sealed" text, "code_verifier_sealed" text NOT NULL, "handle" text, "status" text NOT NULL DEFAULT 'pending', "error" text, "valid_until" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_mcp_server_sign_ins_status" CHECK ("status" IN ('pending', 'done', 'failed', 'used')), CONSTRAINT "chk_mcp_server_sign_ins_owner_kind" CHECK ("owner_kind" IN ('workspace', 'person')), CONSTRAINT "pk_mcp_server_sign_ins_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_mcp_server_sign_ins_state" ON "mcp_server_sign_ins" ("state")`);
        await queryRunner.query(`CREATE INDEX "idx_mcp_server_sign_ins_valid_until" ON "mcp_server_sign_ins" ("valid_until")`);
        await queryRunner.query(`ALTER TABLE "mcp_server_sign_ins" ADD CONSTRAINT "fk_mcp_server_sign_ins_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_server_sign_ins" ADD CONSTRAINT "fk_mcp_server_sign_ins_server_id" FOREIGN KEY ("server_id") REFERENCES "mcp_servers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "mcp_server_sign_ins" ADD CONSTRAINT "fk_mcp_server_sign_ins_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`ALTER TABLE "plugin_calls" ADD "mcp_server_id" uuid`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_calls_mcp_server_id_created_at" ON "plugin_calls" ("mcp_server_id", "created_at" DESC) WHERE "mcp_server_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "plugin_calls" ADD CONSTRAINT "fk_plugin_calls_mcp_server_id" FOREIGN KEY ("mcp_server_id") REFERENCES "mcp_servers"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_calls" DROP CONSTRAINT "fk_plugin_calls_mcp_server_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_plugin_calls_mcp_server_id_created_at"`);
        await queryRunner.query(`ALTER TABLE "plugin_calls" DROP COLUMN "mcp_server_id"`);
        await queryRunner.query(`DROP TABLE "mcp_server_sign_ins"`);
        await queryRunner.query(`DROP TABLE "mcp_server_tools"`);
        await queryRunner.query(`DROP TABLE "mcp_server_connections"`);
        await queryRunner.query(`DROP TABLE "mcp_server_access"`);
        await queryRunner.query(`DROP TABLE "mcp_servers"`);
    }

}
