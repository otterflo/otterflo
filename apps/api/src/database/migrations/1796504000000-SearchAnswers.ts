import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Search answers (contracts/search.md, "Answers"; contracts/spend.md, "Search answers"): one row
 * per answer, with who it charges, its month, its worst case held, what it cost and how it ended.
 * No question, answer or source text: those live in Redis for 24 hours only. The partial index
 * finds answers left holding money (their API instance stopped) to settle them.
 */
export class SearchAnswers1796504000000 implements MigrationInterface {
    name = 'SearchAnswers1796504000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "search_answers" ("id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "parent_id" uuid, "model" jsonb NOT NULL, "status" text NOT NULL DEFAULT 'answering', "month" date NOT NULL, "included" boolean NOT NULL DEFAULT false, "included_day" date, "worst_cents" numeric(16,4) NOT NULL DEFAULT '0', "held_cents" numeric(16,4) NOT NULL DEFAULT '0', "spent_cents" numeric(16,4) NOT NULL DEFAULT '0', "cost_cents" numeric(16,4), "priced" boolean NOT NULL DEFAULT true, "input_tokens" integer NOT NULL DEFAULT '0', "output_tokens" integer NOT NULL DEFAULT '0', "chat_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "settled_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_search_answer_status_in_answering_finished_failed_canceled" CHECK ("status" IN ('answering', 'finished', 'failed', 'canceled')), CONSTRAINT "pk_search_answers_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_search_answers_user_id" ON "search_answers" ("user_id") `);
        await queryRunner.query(`CREATE INDEX "idx_search_answers_month_workspace_id" ON "search_answers" ("workspace_id", "month") `);
        await queryRunner.query(`CREATE INDEX "idx_search_answers_unsettled" ON "search_answers" ("workspace_id", "created_at") WHERE "settled_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "search_answers" ADD CONSTRAINT "fk_search_answers_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "search_answers" ADD CONSTRAINT "fk_search_answers_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "search_answers" ADD CONSTRAINT "fk_search_answers_parent_id" FOREIGN KEY ("parent_id") REFERENCES "search_answers"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "search_answers" ADD CONSTRAINT "fk_search_answers_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "search_answers" DROP CONSTRAINT "fk_search_answers_chat_id"`);
        await queryRunner.query(`ALTER TABLE "search_answers" DROP CONSTRAINT "fk_search_answers_parent_id"`);
        await queryRunner.query(`ALTER TABLE "search_answers" DROP CONSTRAINT "fk_search_answers_user_id"`);
        await queryRunner.query(`ALTER TABLE "search_answers" DROP CONSTRAINT "fk_search_answers_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_answers_unsettled"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_answers_month_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_answers_user_id"`);
        await queryRunner.query(`DROP TABLE "search_answers"`);
    }

}
