import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Database answers in chats (contracts/agent-runs.md, "Events"): `run_source_answers` holds what a
 * chat run's `query_source` or `describe_source` call returned to the agent (masked for the run's
 * person, capped), with the audience and levels it ran as, until the run's `step.finished` for
 * that call takes it into the run's events. What no step took is deleted when the run ends.
 */
export class RunSourceAnswers1795380001100 implements MigrationInterface {
    name = 'RunSourceAnswers1795380001100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "run_source_answers" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "run_id" uuid NOT NULL, "tool" text NOT NULL, "call_key" text NOT NULL, "source_id" uuid NOT NULL, "audience_key" text NOT NULL, "levels_id" text NOT NULL, "answer" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_run_source_answers_tool_in_query_source_describe_source" CHECK ("tool" IN ('query_source', 'describe_source')), CONSTRAINT "pk_run_source_answers_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_run_source_answers_call_key_created_at_run_id" ON "run_source_answers" ("run_id", "call_key", "created_at") `);
        await queryRunner.query(`ALTER TABLE "run_source_answers" ADD CONSTRAINT "fk_run_source_answers_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_source_answers" DROP CONSTRAINT "fk_run_source_answers_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_run_source_answers_call_key_created_at_run_id"`);
        await queryRunner.query(`DROP TABLE "run_source_answers"`);
    }

}
