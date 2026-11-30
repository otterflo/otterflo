import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Data sources (contracts/data-sources.md): `sources`, a database a workspace connected, mounted
 * in one team folder, with its sealed password, audiences, column rules, last introspection and
 * last connection test. Names are unique in a workspace regardless of case.
 */
export class DataSources1795380000100 implements MigrationInterface {
    name = 'DataSources1795380000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "sources" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "team_id" uuid NOT NULL, "kind" text NOT NULL, "name" text NOT NULL, "connection" jsonb NOT NULL, "password_sealed" text, "schemas" jsonb NOT NULL DEFAULT '["public"]', "enforcement" text NOT NULL DEFAULT 'checker', "default_db_role" text NOT NULL DEFAULT 'otterflo_default', "audiences" jsonb NOT NULL DEFAULT '[]', "rules" jsonb NOT NULL DEFAULT '{}', "catalog" jsonb, "status" text NOT NULL DEFAULT 'untested', "last_check" jsonb, "checked_at" TIMESTAMP WITH TIME ZONE, "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_sourc_status_in_untested_ready_warning_refused_unreachable" CHECK ("status" IN ('untested', 'ready', 'warning', 'refused', 'unreachable')), CONSTRAINT "chk_sources_enforcement_in_checker_database" CHECK ("enforcement" IN ('checker', 'database')), CONSTRAINT "chk_sources_kind_in_postgres" CHECK ("kind" IN ('postgres')), CONSTRAINT "pk_sources_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_sources_workspace_id" ON "sources"  ("workspace_id") `);
        await queryRunner.query(`CREATE INDEX "idx_sources_team_id" ON "sources"  ("team_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_sources_workspace_id_lower_name" ON "sources" ("workspace_id", lower("name"))`);
        await queryRunner.query(`ALTER TABLE "sources" ADD CONSTRAINT "fk_sources_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "sources" ADD CONSTRAINT "fk_sources_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "sources" ADD CONSTRAINT "fk_sources_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "sources" DROP CONSTRAINT "fk_sources_created_by"`);
        await queryRunner.query(`ALTER TABLE "sources" DROP CONSTRAINT "fk_sources_team_id"`);
        await queryRunner.query(`ALTER TABLE "sources" DROP CONSTRAINT "fk_sources_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_sources_workspace_id_lower_name"`);
        await queryRunner.query(`DROP INDEX "public"."idx_sources_team_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_sources_workspace_id"`);
        await queryRunner.query(`DROP TABLE "sources"`);
    }

}
