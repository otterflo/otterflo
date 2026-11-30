import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * grep_files through the search index (contracts/search.md, "grep_files and the index"):
 * - `pg_trgm`, a trusted extension since Postgres 13: whoever has CREATE on the database may add
 *   it (the database's owner does; on Amazon RDS, the master user or `rds_superuser`).
 * - `search_documents.grep_state`: whether a file row's text is what grep reads ('exact'), never
 *   read by grep ('skip'), or must be read to know ('check'). Null for chats, messages and
 *   comments, and for files indexed before this migration until the backfill reads them again.
 * - `grep_before`, `grep_after`: the text grep reads around a part that the part doesn't hold:
 *   the end of the part before it, a task file's front matter, a byte order mark.
 * - A GIN trigram index over `grep_before || body || grep_after` for the exact rows.
 * - `search_state.grep_seq`: the change event up to which the index has applied every event;
 *   `grep_done`: the ranges of events applied after a gap.
 */
export class GrepIndex1795413588100 implements MigrationInterface {
    name = 'GrepIndex1795413588100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD "grep_state" text`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD "grep_before" text NOT NULL DEFAULT ''`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD "grep_after" text NOT NULL DEFAULT ''`);
        await queryRunner.query(`ALTER TABLE "search_documents" ADD CONSTRAINT "chk_search_documents_grep_state_in_exact_skip_check" CHECK ("grep_state" IN ('exact', 'skip', 'check'))`);
        await queryRunner.query(`CREATE INDEX "idx_search_documents_grep" ON "search_documents" USING gin (("grep_before" || "body" || "grep_after") gin_trgm_ops) WHERE "grep_state" = 'exact'`);
        await queryRunner.query(`CREATE INDEX "idx_search_documents_grep_check" ON "search_documents" ("workspace_id") WHERE "kind" IN ('file', 'task') AND ("grep_state" IS NULL OR "grep_state" = 'check')`);
        await queryRunner.query(`ALTER TABLE "search_state" ADD "grep_seq" bigint`);
        await queryRunner.query(`ALTER TABLE "search_state" ADD "grep_done" jsonb NOT NULL DEFAULT '[]'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "search_state" DROP COLUMN "grep_done"`);
        await queryRunner.query(`ALTER TABLE "search_state" DROP COLUMN "grep_seq"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_documents_grep_check"`);
        await queryRunner.query(`DROP INDEX "public"."idx_search_documents_grep"`);
        await queryRunner.query(`ALTER TABLE "search_documents" DROP CONSTRAINT "chk_search_documents_grep_state_in_exact_skip_check"`);
        await queryRunner.query(`ALTER TABLE "search_documents" DROP COLUMN "grep_after"`);
        await queryRunner.query(`ALTER TABLE "search_documents" DROP COLUMN "grep_before"`);
        await queryRunner.query(`ALTER TABLE "search_documents" DROP COLUMN "grep_state"`);
        // pg_trgm stays: something else may use it by now.
    }

}
