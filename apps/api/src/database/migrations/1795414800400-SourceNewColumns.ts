import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Recommended rules and new columns (contracts/data-sources.md, "New columns"):
 * - `sources.new_columns`: what columns that appear later get. Sources connected before keep
 *   today's behavior, `hidden` (no rule until an admin sets one); new ones default to
 *   `recommended`, the name rules;
 * - `source_column_notices`, `source_column_notice_done`: the `new_columns` Inbox items, and who
 *   marked them done.
 */
export class SourceNewColumns1795414800400 implements MigrationInterface {
    name = 'SourceNewColumns1795414800400'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "sources" ADD "new_columns" text NOT NULL DEFAULT 'hidden'`);
        await queryRunner.query(`ALTER TABLE "sources" ALTER COLUMN "new_columns" SET DEFAULT 'recommended'`);
        await queryRunner.query(`ALTER TABLE "sources" ADD CONSTRAINT "chk_sources_new_columns_in_recommended_hidden" CHECK ("new_columns" IN ('recommended', 'hidden'))`);
        await queryRunner.query(`CREATE TABLE "source_column_notices" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "source_id" uuid NOT NULL, "policy" text NOT NULL, "counts" jsonb NOT NULL, "columns" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_source_column_notices_policy_in_recommended_hidden" CHECK ("policy" IN ('recommended', 'hidden')), CONSTRAINT "pk_source_column_notices_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_source_column_notices_created_at_workspace_id" ON "source_column_notices" ("workspace_id", "created_at") `);
        await queryRunner.query(`CREATE INDEX "idx_source_column_notices_source_id" ON "source_column_notices" ("source_id") `);
        await queryRunner.query(`CREATE TABLE "source_column_notice_done" ("notice_id" uuid NOT NULL, "user_id" uuid NOT NULL, "done_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_source_column_notice_done_notice_id_user_id" PRIMARY KEY ("notice_id", "user_id"))`);
        await queryRunner.query(`ALTER TABLE "source_column_notices" ADD CONSTRAINT "fk_source_column_notices_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "source_column_notices" ADD CONSTRAINT "fk_source_column_notices_source_id" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "source_column_notice_done" ADD CONSTRAINT "fk_source_column_notice_done_notice_id" FOREIGN KEY ("notice_id") REFERENCES "source_column_notices"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "source_column_notice_done" ADD CONSTRAINT "fk_source_column_notice_done_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "source_column_notice_done" DROP CONSTRAINT "fk_source_column_notice_done_user_id"`);
        await queryRunner.query(`ALTER TABLE "source_column_notice_done" DROP CONSTRAINT "fk_source_column_notice_done_notice_id"`);
        await queryRunner.query(`ALTER TABLE "source_column_notices" DROP CONSTRAINT "fk_source_column_notices_source_id"`);
        await queryRunner.query(`ALTER TABLE "source_column_notices" DROP CONSTRAINT "fk_source_column_notices_workspace_id"`);
        await queryRunner.query(`DROP TABLE "source_column_notice_done"`);
        await queryRunner.query(`DROP INDEX "public"."idx_source_column_notices_source_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_source_column_notices_created_at_workspace_id"`);
        await queryRunner.query(`DROP TABLE "source_column_notices"`);
        await queryRunner.query(`ALTER TABLE "sources" DROP CONSTRAINT "chk_sources_new_columns_in_recommended_hidden"`);
        await queryRunner.query(`ALTER TABLE "sources" DROP COLUMN "new_columns"`);
    }

}
