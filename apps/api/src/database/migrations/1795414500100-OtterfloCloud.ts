import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Otterflo Cloud (contracts/cloud-services.md, "What is stored on the server"): the server's own
 * id (`server_identity`, one row), its link to Otterflo Cloud (`cloud_links`, one row while linked,
 * with the sealed key and the events cursor) and the link requests of "Sign-in and return"
 * (`cloud_link_requests`). PrimaryAPI goes: its per-workspace key table is dropped, accounts lose
 * `connected_app_id` (an account's own id names it in the cloud) and are `via` `cloud` or `direct`,
 * and connect flows keep the connect service's `session_id` instead of PrimaryAPI's `invite_id`.
 * Accounts made through PrimaryAPI can't be used through the cloud: they become `disconnected`.
 */
export class OtterfloCloud1795414500100 implements MigrationInterface {
    name = 'OtterfloCloud1795414500100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "server_identity" ("server_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_server_identity_server_id" PRIMARY KEY ("server_id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_server_identity_one_row" ON "server_identity" ((true))`);

        await queryRunner.query(`CREATE TABLE "cloud_links" ("id" smallint NOT NULL DEFAULT 1, "instance_id" text NOT NULL, "key_sealed" text, "key_last4" text, "key_source" text NOT NULL, "name" text NOT NULL, "account_name" text, "plan_name" text, "services" jsonb NOT NULL DEFAULT '{}', "linked_by" uuid, "linked_at" TIMESTAMP WITH TIME ZONE, "status" text NOT NULL DEFAULT 'linked', "status_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "status_reason" text, "checked_at" TIMESTAMP WITH TIME ZONE, "events_cursor" bigint NOT NULL DEFAULT 0, "events_secret_sealed" text, "limits" jsonb NOT NULL DEFAULT '[]', "storage_used_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_cloud_links_one_row" CHECK ("id" = 1), CONSTRAINT "chk_cloud_links_key_source" CHECK ("key_source" IN ('link', 'pasted', 'environment', 'service')), CONSTRAINT "chk_cloud_links_status" CHECK ("status" IN ('linked', 'key_refused', 'revoked', 'unreachable', 'upgrade_required')), CONSTRAINT "pk_cloud_links_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "cloud_links" ADD CONSTRAINT "fk_cloud_links_linked_by" FOREIGN KEY ("linked_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "cloud_link_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "state_hash" text NOT NULL, "verifier_sealed" text NOT NULL, "services" jsonb NOT NULL DEFAULT '[]', "status" text NOT NULL DEFAULT 'pending', "reason" text, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_cloud_link_requests_status" CHECK ("status" IN ('pending', 'linked', 'failed', 'expired', 'canceled')), CONSTRAINT "pk_cloud_link_requests_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_cloud_link_requests_state_hash" ON "cloud_link_requests" ("state_hash")`);
        await queryRunner.query(`CREATE INDEX "idx_cloud_link_requests_user_id" ON "cloud_link_requests" ("user_id")`);
        await queryRunner.query(`ALTER TABLE "cloud_link_requests" ADD CONSTRAINT "fk_cloud_link_requests_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`DROP TABLE "plugin_primaryapi_links"`);

        await queryRunner.query(`ALTER TABLE "plugin_accounts" DROP CONSTRAINT "chk_plugin_accounts_via_in_primaryapi_direct"`);
        await queryRunner.query(`UPDATE "plugin_accounts" SET "via" = 'cloud', "status" = 'disconnected', "status_message" = 'Otterflo Cloud replaced PrimaryAPI. Connect it again.' WHERE "via" = 'primaryapi'`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD CONSTRAINT "chk_plugin_accounts_via_in_cloud_direct" CHECK ("via" IN ('cloud', 'direct'))`);
        await queryRunner.query(`DROP INDEX "uq_plugin_accounts_connected_app_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" DROP COLUMN "connected_app_id"`);

        await queryRunner.query(`UPDATE "plugin_connect_flows" SET "status" = 'expired', "finished_at" = now() WHERE "status" = 'pending'`);
        await queryRunner.query(`DROP INDEX "idx_plugin_connect_flows_invite_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" DROP COLUMN "invite_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" ADD "session_id" text`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_connect_flows_session_id" ON "plugin_connect_flows" ("session_id")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "idx_plugin_connect_flows_session_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" DROP COLUMN "session_id"`);
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" ADD "invite_id" text`);
        await queryRunner.query(`CREATE INDEX "idx_plugin_connect_flows_invite_id" ON "plugin_connect_flows" ("invite_id")`);

        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD "connected_app_id" text`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_plugin_accounts_connected_app_id" ON "plugin_accounts" ("connected_app_id") WHERE "connected_app_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" DROP CONSTRAINT "chk_plugin_accounts_via_in_cloud_direct"`);
        await queryRunner.query(`UPDATE "plugin_accounts" SET "via" = 'primaryapi', "status" = 'disconnected' WHERE "via" = 'cloud'`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD CONSTRAINT "chk_plugin_accounts_via_in_primaryapi_direct" CHECK ("via" IN ('primaryapi', 'direct'))`);

        await queryRunner.query(`CREATE TABLE "plugin_primaryapi_links" ("workspace_id" uuid NOT NULL, "key_sealed" text NOT NULL, "key_last4" text NOT NULL, "added_by" uuid, "added_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "webhook_secret_sealed" text, "webhook_endpoint_id" text, "hook_id" text NOT NULL, "status" text NOT NULL DEFAULT 'connected', "checked_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_plug_prim_link_status_in_connected_key_refused_unreachable" CHECK ("status" IN ('connected', 'key_refused', 'unreachable')), CONSTRAINT "pk_plugin_primaryapi_links_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_plugin_primaryapi_links_hook_id" ON "plugin_primaryapi_links" ("hook_id")`);
        await queryRunner.query(`ALTER TABLE "plugin_primaryapi_links" ADD CONSTRAINT "fk_plugin_primaryapi_links_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "plugin_primaryapi_links" ADD CONSTRAINT "fk_plugin_primaryapi_links_added_by" FOREIGN KEY ("added_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`DROP TABLE "cloud_link_requests"`);
        await queryRunner.query(`DROP TABLE "cloud_links"`);
        await queryRunner.query(`DROP TABLE "server_identity"`);
    }

}
