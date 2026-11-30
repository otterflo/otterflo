import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Requests for access to a chat (contracts/chat-sharing.md, "Requesting access"):
 * `chat_access_requests`, one row per request. A row hangs on the requester's membership of the
 * chat's workspace, so it goes when they leave; a person has at most one open request per chat.
 */
export class ChatAccessRequests1795380000400 implements MigrationInterface {
    name = 'ChatAccessRequests1795380000400'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "chat_access_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "chat_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "requester_id" uuid NOT NULL, "access" text NOT NULL, "note" text, "status" text NOT NULL DEFAULT 'open', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "answered_by" uuid, "answered_at" TIMESTAMP WITH TIME ZONE, "granted_access" text, "answer_note" text, "done_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_chat_access_requests_access_in_view_reply" CHECK ("access" IN ('view', 'reply')), CONSTRAINT "chk_chat_access_requests_granted_access_in_view_reply" CHECK ("granted_access" IN ('view', 'reply')), CONSTRAINT "chk_ch_ac_re_status_in_open_approved_denied_withdrawn_expired" CHECK ("status" IN ('open', 'approved', 'denied', 'withdrawn', 'expired')), CONSTRAINT "pk_chat_access_requests_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_chat_access_requests_chat_id_requester_id_open" ON "chat_access_requests" ("chat_id", "requester_id") WHERE "status" = 'open'`);
        await queryRunner.query(`CREATE INDEX "idx_chat_access_requests_created_at_requester_id" ON "chat_access_requests" ("requester_id", "created_at") `);
        await queryRunner.query(`CREATE INDEX "idx_chat_access_requests_status_workspace_id" ON "chat_access_requests" ("workspace_id", "status") `);
        await queryRunner.query(`ALTER TABLE "chat_access_requests" ADD CONSTRAINT "fk_chat_access_requests_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_access_requests" ADD CONSTRAINT "fk_chat_access_requests_requester_id_workspace_id" FOREIGN KEY ("workspace_id", "requester_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_access_requests" ADD CONSTRAINT "fk_chat_access_requests_answered_by" FOREIGN KEY ("answered_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_access_requests" DROP CONSTRAINT "fk_chat_access_requests_answered_by"`);
        await queryRunner.query(`ALTER TABLE "chat_access_requests" DROP CONSTRAINT "fk_chat_access_requests_requester_id_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "chat_access_requests" DROP CONSTRAINT "fk_chat_access_requests_chat_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_access_requests_status_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_access_requests_created_at_requester_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_chat_access_requests_chat_id_requester_id_open"`);
        await queryRunner.query(`DROP TABLE "chat_access_requests"`);
    }

}
