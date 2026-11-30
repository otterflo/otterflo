import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Asking to go over a monthly budget (contracts/spend.md, "Asking to go over"):
 * - `spend_requests`: a person's request to go over the budget that refused their run, with the
 *   run to start once an owner or admin allows it. It hangs on the asker's membership, so it goes
 *   when they leave;
 * - `spend_grants`: every grant: a budget raised for a month, or one run allowed past it.
 */
export class SpendRequests1795380000700 implements MigrationInterface {
    name = 'SpendRequests1795380000700'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "spend_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "asked_by" uuid NOT NULL, "budget_id" uuid NOT NULL, "month" date NOT NULL, "kind" text NOT NULL, "task_id" text, "chat_id" uuid, "stopped_run_id" uuid, "start" jsonb NOT NULL, "status" text NOT NULL DEFAULT 'pending', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "decided_by" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "allowed_cents" integer, "raised_cents" integer, "started_run_id" uuid, "start_error" text, "done_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_spend_requests_status" CHECK ("status" IN ('pending', 'deciding', 'allowed', 'raised', 'denied', 'expired')), CONSTRAINT "chk_spend_requests_kind" CHECK ("kind" IN ('task', 'chat')), CONSTRAINT "pk_spend_requests_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_spend_requests_workspace_status" ON "spend_requests" ("workspace_id", "status") `);
        await queryRunner.query(`CREATE INDEX "idx_spend_requests_asked_by" ON "spend_requests" ("asked_by", "created_at") `);
        await queryRunner.query(`CREATE TABLE "spend_grants" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "budget_id" uuid NOT NULL, "month" date NOT NULL, "kind" text NOT NULL, "amount_cents" integer NOT NULL, "run_id" uuid, "request_id" uuid, "granted_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_spend_grants_kind" CHECK ("kind" IN ('raise', 'allow_run')), CONSTRAINT "chk_spend_grants_amount" CHECK ("amount_cents" > 0), CONSTRAINT "pk_spend_grants_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_spend_grants_budget_month" ON "spend_grants" ("budget_id", "month") `);
        await queryRunner.query(`CREATE INDEX "idx_spend_grants_run_id" ON "spend_grants" ("run_id") `);
        await queryRunner.query(`ALTER TABLE "spend_requests" ADD CONSTRAINT "fk_spend_requests_asked_by_workspace_id" FOREIGN KEY ("workspace_id", "asked_by") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_requests" ADD CONSTRAINT "fk_spend_requests_budget_id" FOREIGN KEY ("budget_id") REFERENCES "spend_budgets"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_requests" ADD CONSTRAINT "fk_spend_requests_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_requests" ADD CONSTRAINT "fk_spend_requests_stopped_run_id" FOREIGN KEY ("stopped_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_requests" ADD CONSTRAINT "fk_spend_requests_decided_by" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_requests" ADD CONSTRAINT "fk_spend_requests_started_run_id" FOREIGN KEY ("started_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_grants" ADD CONSTRAINT "fk_spend_grants_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_grants" ADD CONSTRAINT "fk_spend_grants_budget_id" FOREIGN KEY ("budget_id") REFERENCES "spend_budgets"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_grants" ADD CONSTRAINT "fk_spend_grants_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_grants" ADD CONSTRAINT "fk_spend_grants_request_id" FOREIGN KEY ("request_id") REFERENCES "spend_requests"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "spend_grants" ADD CONSTRAINT "fk_spend_grants_granted_by" FOREIGN KEY ("granted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "spend_grants" DROP CONSTRAINT "fk_spend_grants_granted_by"`);
        await queryRunner.query(`ALTER TABLE "spend_grants" DROP CONSTRAINT "fk_spend_grants_request_id"`);
        await queryRunner.query(`ALTER TABLE "spend_grants" DROP CONSTRAINT "fk_spend_grants_run_id"`);
        await queryRunner.query(`ALTER TABLE "spend_grants" DROP CONSTRAINT "fk_spend_grants_budget_id"`);
        await queryRunner.query(`ALTER TABLE "spend_grants" DROP CONSTRAINT "fk_spend_grants_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "spend_requests" DROP CONSTRAINT "fk_spend_requests_started_run_id"`);
        await queryRunner.query(`ALTER TABLE "spend_requests" DROP CONSTRAINT "fk_spend_requests_decided_by"`);
        await queryRunner.query(`ALTER TABLE "spend_requests" DROP CONSTRAINT "fk_spend_requests_stopped_run_id"`);
        await queryRunner.query(`ALTER TABLE "spend_requests" DROP CONSTRAINT "fk_spend_requests_chat_id"`);
        await queryRunner.query(`ALTER TABLE "spend_requests" DROP CONSTRAINT "fk_spend_requests_budget_id"`);
        await queryRunner.query(`ALTER TABLE "spend_requests" DROP CONSTRAINT "fk_spend_requests_asked_by_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_spend_grants_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_spend_grants_budget_month"`);
        await queryRunner.query(`DROP TABLE "spend_grants"`);
        await queryRunner.query(`DROP INDEX "public"."idx_spend_requests_asked_by"`);
        await queryRunner.query(`DROP INDEX "public"."idx_spend_requests_workspace_status"`);
        await queryRunner.query(`DROP TABLE "spend_requests"`);
    }

}
