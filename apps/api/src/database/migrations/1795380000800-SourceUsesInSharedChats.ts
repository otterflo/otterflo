import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Data sources in shared chats (contracts/chat-sharing.md, "Hidden parts"):
 * - `source_level_sets`: the column levels a look at a data source saw (an audience's levels as
 *   the runner was sent them), by an id made from the source, the audience and the levels;
 * - `run_roots.sources`: the data sources a chat run's `query_source` or `describe_source` step or
 *   card looked at, as `<sourceId>:<audienceId>:<levelsId>` (`default` for the default audience);
 * - `run_source_calls`: the audience and levels each of a run's calls to those tools actually ran with;
 * - `chat_messages.source_uses`: the same keys for what an agent's run had looked at before the
 *   message. Agents' messages whose run never called a source tool get `{}`; the others stay null,
 *   which counts as every source their person can query now.
 */
export class SourceUsesInSharedChats1795380000800 implements MigrationInterface {
    name = 'SourceUsesInSharedChats1795380000800'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "source_level_sets" ("id" text NOT NULL, "source_id" uuid NOT NULL, "audience_key" text NOT NULL, "levels" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_source_level_sets_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_source_level_sets_source_id" ON "source_level_sets" ("source_id") `);
        await queryRunner.query(`ALTER TABLE "source_level_sets" ADD CONSTRAINT "fk_source_level_sets_source_id" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "run_roots" ADD "sources" text array NOT NULL DEFAULT '{}'`);
        await queryRunner.query(`CREATE TABLE "run_source_calls" ("run_id" uuid NOT NULL, "source_id" uuid NOT NULL, "audience_key" text NOT NULL, "levels_id" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_run_source_calls_run_id_source_id_audience_key_levels_id" PRIMARY KEY ("run_id", "source_id", "audience_key", "levels_id"))`);
        await queryRunner.query(`ALTER TABLE "run_source_calls" ADD CONSTRAINT "fk_run_source_calls_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "chat_messages" ADD "source_uses" text array`);
        await queryRunner.query(`UPDATE "chat_messages" m SET "source_uses" = '{}'
            WHERE m."role" = 'assistant' AND NOT EXISTS (
              SELECT 1 FROM "run_events" e
              WHERE e."run_id" = m."run_id" AND e."type" IN ('step.started', 'approval.requested')
                AND (e."data"->'tool'->>'name' IN ('query_source', 'describe_source') OR e."data"->'approval'->>'tool' IN ('query_source', 'describe_source')))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "chat_messages" DROP COLUMN "source_uses"`);
        await queryRunner.query(`ALTER TABLE "run_source_calls" DROP CONSTRAINT "fk_run_source_calls_run_id"`);
        await queryRunner.query(`DROP TABLE "run_source_calls"`);
        await queryRunner.query(`ALTER TABLE "run_roots" DROP COLUMN "sources"`);
        await queryRunner.query(`ALTER TABLE "source_level_sets" DROP CONSTRAINT "fk_source_level_sets_source_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_source_level_sets_source_id"`);
        await queryRunner.query(`DROP TABLE "source_level_sets"`);
    }

}
