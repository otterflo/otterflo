import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Skills (contracts/skills.md): the index of skill folders (`skills`, derived from the files and
 * rebuilt at will), what isn't in the files (`skill_states`: off and held; `skill_sources`: who
 * made each and its scan), each use (`skill_uses`), what each run listed and materialized and the
 * names it gave them (`run_skills`), agents' and imports' changes with Ask first's cards
 * (`skill_changes`), imports (`skill_imports`), the workspace's own skills' files and versions
 * (`workspace_skill_files`), the switches (`skill_settings`, `team_skill_settings`) and which
 * workspaces the index has read whole (`skill_index_workspaces`). `skills.tsv` holds the title,
 * name, description and `when_to_use` with search's `simple` configuration.
 */
export class Skills1796607000000 implements MigrationInterface {
    name = 'Skills1796607000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "run_skills" ("run_id" uuid NOT NULL, "skill_id" uuid NOT NULL, "name" text NOT NULL, "path" text NOT NULL, "root_id" uuid, "listed" boolean NOT NULL DEFAULT false, "materialized" boolean NOT NULL DEFAULT false, "shadowed_by" uuid, CONSTRAINT "pk_run_skills_run_id_skill_id" PRIMARY KEY ("run_id", "skill_id"))`);
        await queryRunner.query(`CREATE TABLE "skill_changes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "skill_id" uuid, "kind" text NOT NULL, "status" text NOT NULL, "scope" text NOT NULL, "team_id" uuid, "project_id" uuid, "title" text NOT NULL, "name" text, "share_to" jsonb, "previous_version" integer, "version" integer, "reason" text, "by" jsonb, "run_id" uuid, "chat_id" uuid, "task_id" text, "detail" jsonb, "asks" text, "approval_id" uuid, "decided_by" jsonb, "decided_at" TIMESTAMP WITH TIME ZONE, "expires_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_s_c_stat_in_save_save_for_pers_pend_adde_dism_expi_undo" CHECK ("status" IN ('saved', 'saved_for_person', 'pending', 'added', 'dismissed', 'expired', 'undone')), CONSTRAINT "chk_skill_changes_kind_in_made_improved_imported_deleted" CHECK ("kind" IN ('made', 'improved', 'imported', 'deleted')), CONSTRAINT "pk_skill_changes_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_skill_changes_task_id" ON "skill_changes"  ("task_id") `);
        await queryRunner.query(`CREATE INDEX "idx_skill_changes_chat_id" ON "skill_changes"  ("chat_id") `);
        await queryRunner.query(`CREATE INDEX "idx_skill_changes_created_at_workspace_id" ON "skill_changes"  ("workspace_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "skill_imports" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "from" jsonb NOT NULL, "scope" text NOT NULL, "team_id" uuid, "project_id" uuid, "status" text NOT NULL, "skills" uuid array NOT NULL DEFAULT '{}', "held" integer NOT NULL DEFAULT '0', "errors" jsonb NOT NULL DEFAULT '[]', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "finished_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_skill_imports_status_in_running_done_failed" CHECK ("status" IN ('running', 'done', 'failed')), CONSTRAINT "pk_skill_imports_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_skill_imports_created_at_workspace_id" ON "skill_imports"  ("workspace_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "skill_settings" ("workspace_id" uuid NOT NULL, "agents_save" boolean NOT NULL DEFAULT true, "offer_to_save" boolean NOT NULL DEFAULT true, "import_github" boolean NOT NULL DEFAULT true, "import_upload" boolean NOT NULL DEFAULT true, "mode" text NOT NULL DEFAULT 'auto', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_skill_settings_mode_in_auto_ask" CHECK ("mode" IN ('auto', 'ask')), CONSTRAINT "pk_skill_settings_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`CREATE TABLE "team_skill_settings" ("team_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "mode" text NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_team_skill_settings_mode_in_auto_ask" CHECK ("mode" IN ('auto', 'ask')), CONSTRAINT "pk_team_skill_settings_team_id" PRIMARY KEY ("team_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_team_skill_settings_workspace_id" ON "team_skill_settings"  ("workspace_id") `);
        await queryRunner.query(`CREATE TABLE "skill_index_workspaces" ("workspace_id" uuid NOT NULL, "version" integer NOT NULL, "indexed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_skill_index_workspaces_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`CREATE TABLE "skill_sources" ("skill_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "kind" text NOT NULL, "by" jsonb, "imported_from" jsonb, "imported_at" TIMESTAMP WITH TIME ZONE, "copied_from" text, "scan" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "gone_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_skill_sources_kind_in_person_agent_import" CHECK ("kind" IN ('person', 'agent', 'import')), CONSTRAINT "pk_skill_sources_skill_id" PRIMARY KEY ("skill_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_skill_sources_workspace_id" ON "skill_sources"  ("workspace_id") `);
        await queryRunner.query(`CREATE TABLE "skill_uses" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "skill_id" uuid NOT NULL, "run_id" uuid, "user_id" uuid, "agent" jsonb, "via" text NOT NULL, "step_id" text, "at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_skill_uses_via_in_native_mcp" CHECK ("via" IN ('native', 'mcp')), CONSTRAINT "pk_skill_uses_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_skill_uses_at_workspace_id" ON "skill_uses"  ("workspace_id", "at") `);
        await queryRunner.query(`CREATE INDEX "idx_skill_uses_at_skill_id" ON "skill_uses"  ("skill_id", "at") `);
        await queryRunner.query(`CREATE TABLE "skill_states" ("skill_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "state" text NOT NULL, "by" jsonb, "reason" text, "version" integer, "at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "gone_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_skill_states_state_in_off_held" CHECK ("state" IN ('off', 'held')), CONSTRAINT "pk_skill_states_skill_id" PRIMARY KEY ("skill_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_skill_states_workspace_id" ON "skill_states"  ("workspace_id") `);
        await queryRunner.query(`CREATE TABLE "skills" ("id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "skill_node_id" uuid, "root_id" uuid, "scope" text NOT NULL, "team_id" uuid, "project_id" uuid, "user_id" uuid, "path" text NOT NULL, "title" text NOT NULL, "name" text NOT NULL, "written_name" text, "description" text, "when_to_use" text, "listed" boolean NOT NULL DEFAULT true, "front_matter" jsonb NOT NULL DEFAULT '{}', "dropped_keys" text array NOT NULL DEFAULT '{}', "files" jsonb NOT NULL DEFAULT '[]', "bytes" bigint NOT NULL DEFAULT '0', "version" integer NOT NULL, "files_seq" bigint, "problem" text, "tsv" tsvector NOT NULL, "event_seq" bigint, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_by" jsonb, "indexed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_skills_scope_in_workspace_team_project_personal" CHECK ("scope" IN ('workspace', 'team', 'project', 'personal')), CONSTRAINT "pk_skills_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_skills_root_id_workspace_id" ON "skills"  ("workspace_id", "root_id") `);
        await queryRunner.query(`CREATE INDEX "idx_skills_scope_workspace_id" ON "skills"  ("workspace_id", "scope") `);
        await queryRunner.query(`CREATE TABLE "workspace_skill_files" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "skill_id" uuid NOT NULL, "path" text NOT NULL, "version" integer NOT NULL, "content" bytea NOT NULL, "deleted" boolean NOT NULL DEFAULT false, "reason" text, "restored_from" integer, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_by" jsonb, CONSTRAINT "pk_workspace_skill_files_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_workspace_skill_files_workspace_id" ON "workspace_skill_files"  ("workspace_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "idx_workspace_skill_files_path_skill_id_version" ON "workspace_skill_files"  ("skill_id", "path", "version") `);
        await queryRunner.query(`ALTER TABLE "run_skills" ADD CONSTRAINT "fk_run_skills_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "skill_changes" ADD CONSTRAINT "fk_skill_changes_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "skill_imports" ADD CONSTRAINT "fk_skill_imports_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "skill_settings" ADD CONSTRAINT "fk_skill_settings_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "team_skill_settings" ADD CONSTRAINT "fk_team_skill_settings_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "team_skill_settings" ADD CONSTRAINT "fk_team_skill_settings_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "skill_index_workspaces" ADD CONSTRAINT "fk_skill_index_workspaces_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "skill_uses" ADD CONSTRAINT "fk_skill_uses_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "skills" ADD CONSTRAINT "fk_skills_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_skill_files" ADD CONSTRAINT "fk_workspace_skill_files_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`CREATE INDEX "ix_skills_tsv" ON "skills" USING GIN ("tsv")`);
        await queryRunner.query(`CREATE INDEX "idx_skill_changes_skill_id" ON "skill_changes" ("skill_id")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_skill_changes_skill_id"`);
        await queryRunner.query(`DROP INDEX "public"."ix_skills_tsv"`);
        await queryRunner.query(`ALTER TABLE "workspace_skill_files" DROP CONSTRAINT "fk_workspace_skill_files_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "skills" DROP CONSTRAINT "fk_skills_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "skill_uses" DROP CONSTRAINT "fk_skill_uses_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "skill_index_workspaces" DROP CONSTRAINT "fk_skill_index_workspaces_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "team_skill_settings" DROP CONSTRAINT "fk_team_skill_settings_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "team_skill_settings" DROP CONSTRAINT "fk_team_skill_settings_team_id"`);
        await queryRunner.query(`ALTER TABLE "skill_settings" DROP CONSTRAINT "fk_skill_settings_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "skill_imports" DROP CONSTRAINT "fk_skill_imports_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "skill_changes" DROP CONSTRAINT "fk_skill_changes_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "run_skills" DROP CONSTRAINT "fk_run_skills_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_skill_files_path_skill_id_version"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_skill_files_workspace_id"`);
        await queryRunner.query(`DROP TABLE "workspace_skill_files"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skills_scope_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skills_root_id_workspace_id"`);
        await queryRunner.query(`DROP TABLE "skills"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skill_states_workspace_id"`);
        await queryRunner.query(`DROP TABLE "skill_states"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skill_uses_at_skill_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skill_uses_at_workspace_id"`);
        await queryRunner.query(`DROP TABLE "skill_uses"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skill_sources_workspace_id"`);
        await queryRunner.query(`DROP TABLE "skill_sources"`);
        await queryRunner.query(`DROP TABLE "skill_index_workspaces"`);
        await queryRunner.query(`DROP INDEX "public"."idx_team_skill_settings_workspace_id"`);
        await queryRunner.query(`DROP TABLE "team_skill_settings"`);
        await queryRunner.query(`DROP TABLE "skill_settings"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skill_imports_created_at_workspace_id"`);
        await queryRunner.query(`DROP TABLE "skill_imports"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skill_changes_created_at_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skill_changes_chat_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_skill_changes_task_id"`);
        await queryRunner.query(`DROP TABLE "skill_changes"`);
        await queryRunner.query(`DROP TABLE "run_skills"`);
    }

}
