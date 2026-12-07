import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * What a card carries beside its input (contracts/agent-swarms.md, "Approvals", "Asking the person:
 * decision cards"): a start_helpers card's `start`, a decision card's key, its pull request and
 * whether its answer reached the run. And a standing lead's plan file (contracts/agent-swarms.md, "A
 * lead that stays"): one per chat and person, kept once its lead first writes it. Nothing to fill
 * in: no card carried more, and no lead kept a plan, before.
 */
export class DecisionCardsAndPlans1796500500000 implements MigrationInterface {
    name = 'DecisionCardsAndPlans1796500500000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "approvals" ADD "card" jsonb`);
        // Open decision cards and answers not yet delivered, by run: what a turn's end and the sweep read.
        await queryRunner.query(`CREATE INDEX "idx_approvals_decision_cards" ON "approvals" ("run_id") WHERE "tool" IN ('ask_person', 'ask_to_merge')`);
        await queryRunner.query(`CREATE TABLE "chat_plans" ("chat_id" uuid NOT NULL, "user_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "path" text NOT NULL, "written_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_chat_plans" PRIMARY KEY ("chat_id", "user_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_chat_plans_workspace_id" ON "chat_plans" ("workspace_id") `);
        await queryRunner.query(`ALTER TABLE "chat_plans" ADD CONSTRAINT "fk_chat_plans_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_plans" ADD CONSTRAINT "fk_chat_plans_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_plans" ADD CONSTRAINT "fk_chat_plans_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_plans" DROP CONSTRAINT "fk_chat_plans_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "chat_plans" DROP CONSTRAINT "fk_chat_plans_user_id"`);
        await queryRunner.query(`ALTER TABLE "chat_plans" DROP CONSTRAINT "fk_chat_plans_chat_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_plans_workspace_id"`);
        await queryRunner.query(`DROP TABLE "chat_plans"`);
        await queryRunner.query(`DROP INDEX "public"."idx_approvals_decision_cards"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP COLUMN "card"`);
    }

}
