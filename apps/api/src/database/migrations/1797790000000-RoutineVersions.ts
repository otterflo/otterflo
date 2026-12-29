import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The record of a routine's changes (contracts/routines.md, "Changes"): `routine_versions` holds who
 * made each one, and what the fields it changed said before and after, in the shape PATCH takes.
 * `kind`, `reason` and `fields` have no check, so a later version can add one. Nothing is written for
 * the changes made before it. And an index on `routines.chat_id`: the routine whose chat this is.
 */
export class RoutineVersions1797790000000 implements MigrationInterface {
    name = 'RoutineVersions1797790000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "routine_versions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "routine_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "team_id" uuid NOT NULL, "version" integer NOT NULL, "kind" text NOT NULL, "reason" text, "changed_by" uuid, "agent" jsonb, "run_id" uuid, "chat_id" uuid, "fields" text array NOT NULL, "before" jsonb, "after" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_routine_versions_routine_id_version" UNIQUE ("routine_id", "version"), CONSTRAINT "pk_routine_versions_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_routine_versions_created_at_id_workspace_id" ON "routine_versions" ("workspace_id", "created_at", "id") `);
        await queryRunner.query(`CREATE INDEX "idx_routine_versions_chat_id_created_at" ON "routine_versions" ("chat_id", "created_at") WHERE "chat_id" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "routine_versions" ADD CONSTRAINT "fk_routine_versions_routine_id" FOREIGN KEY ("routine_id") REFERENCES "routines"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "routine_versions" ADD CONSTRAINT "fk_routine_versions_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "routine_versions" ADD CONSTRAINT "fk_routine_versions_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "routine_versions" ADD CONSTRAINT "fk_routine_versions_changed_by" FOREIGN KEY ("changed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "routine_versions" ADD CONSTRAINT "fk_routine_versions_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`CREATE INDEX "idx_routines_chat_id" ON "routines" ("chat_id") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_routines_chat_id"`);
        await queryRunner.query(`DROP TABLE "routine_versions"`);
    }

}
