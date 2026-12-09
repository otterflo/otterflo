import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Memory (contracts/memory.md): the index of the MEMORY.md files (`memory_files`, `memory_facts`,
 * derived and rebuilt at will), the workspace's own file (`workspace_memory`, every version),
 * Ask first's suggestions, forgetting's tombstones, Not now, extraction's windows, watermarks and
 * model calls, the notes every automatic save leaves, the settings, and what each run loaded.
 */
export class Memory1796606000000 implements MigrationInterface {
    name = 'Memory1796606000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);

        await queryRunner.query(`CREATE TABLE "memory_files" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "node_id" uuid, "root_id" uuid, "scope" text NOT NULL, "team_id" uuid, "project_id" uuid, "user_id" uuid, "path" text NOT NULL, "version" integer NOT NULL DEFAULT 0, "event_seq" bigint, "bytes" integer NOT NULL DEFAULT 0, "facts" integer NOT NULL DEFAULT 0, "past" integer NOT NULL DEFAULT 0, "problem" text, "indexed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_memory_files_scope" CHECK ("scope" IN ('workspace', 'team', 'project', 'personal')), CONSTRAINT "chk_memory_files_problem" CHECK ("problem" IS NULL OR "problem" IN ('over_limit', 'unreadable')), CONSTRAINT "chk_memory_files_owner" CHECK (("scope" = 'workspace' AND "node_id" IS NULL) OR ("scope" <> 'workspace' AND "node_id" IS NOT NULL AND "root_id" IS NOT NULL)), CONSTRAINT "pk_memory_files_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_memory_files_node_id" ON "memory_files" ("node_id") WHERE "node_id" IS NOT NULL`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_memory_files_workspace" ON "memory_files" ("workspace_id") WHERE "scope" = 'workspace'`);
        await queryRunner.query(`CREATE INDEX "idx_memory_files_workspace_scope" ON "memory_files" ("workspace_id", "scope")`);
        await queryRunner.query(`CREATE INDEX "idx_memory_files_root" ON "memory_files" ("workspace_id", "root_id")`);
        await queryRunner.query(`ALTER TABLE "memory_files" ADD CONSTRAINT "fk_memory_files_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_files" ADD CONSTRAINT "fk_memory_files_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_files" ADD CONSTRAINT "fk_memory_files_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "memory_facts" ("file_id" uuid NOT NULL, "ordinal" integer NOT NULL, "workspace_id" uuid NOT NULL, "memory_id" text NOT NULL, "section" text NOT NULL, "text" text NOT NULL, "kind" text NOT NULL DEFAULT 'fact', "since" date NOT NULL, "since_seen" boolean NOT NULL DEFAULT false, "until" date, "source" jsonb, "confirmed_by" text array NOT NULL DEFAULT '{}', "replaces" text, "share_to" text, "hidden" boolean NOT NULL DEFAULT false, "secret" boolean NOT NULL DEFAULT false, "fingerprint" text NOT NULL, "added_by" jsonb, "added_at" TIMESTAMP WITH TIME ZONE, "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('simple', "text")) STORED, CONSTRAINT "chk_memory_facts_section" CHECK ("section" IN ('current', 'past')), CONSTRAINT "pk_memory_facts" PRIMARY KEY ("file_id", "ordinal"))`);
        await queryRunner.query(`CREATE INDEX "idx_memory_facts_memory_id" ON "memory_facts" ("workspace_id", "memory_id")`);
        await queryRunner.query(`CREATE INDEX "idx_memory_facts_tsv" ON "memory_facts" USING gin ("tsv")`);
        await queryRunner.query(`ALTER TABLE "memory_facts" ADD CONSTRAINT "fk_memory_facts_file_id" FOREIGN KEY ("file_id") REFERENCES "memory_files"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_facts" ADD CONSTRAINT "fk_memory_facts_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "workspace_memory" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "version" integer NOT NULL, "content" text NOT NULL, "reason" text, "restored_from" integer, "created_by" uuid, "created_by_name" text NOT NULL, "agent" jsonb, "run_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_workspace_memory_version" CHECK ("version" > 0), CONSTRAINT "uq_workspace_memory_version" UNIQUE ("workspace_id", "version"), CONSTRAINT "pk_workspace_memory_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`ALTER TABLE "workspace_memory" ADD CONSTRAINT "fk_workspace_memory_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_memory" ADD CONSTRAINT "fk_workspace_memory_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "memory_suggestions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "scope" text NOT NULL, "team_id" uuid, "project_id" uuid, "scope_key" text NOT NULL, "text" text NOT NULL, "fact_kind" text NOT NULL DEFAULT 'fact', "since" date NOT NULL, "replaces" text, "source" text, "evidence" jsonb NOT NULL DEFAULT '[]', "asker_id" uuid NOT NULL, "asker_agent" jsonb, "run_id" uuid, "chat_id" uuid, "task_id" text, "from" text NOT NULL, "status" text NOT NULL DEFAULT 'pending', "decided_by" uuid, "memory_id" text, "fingerprint" text NOT NULL, "reason" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "handled_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_memory_suggestions_scope" CHECK ("scope" IN ('workspace', 'team', 'project')), CONSTRAINT "chk_memory_suggestions_from" CHECK ("from" IN ('extraction', 'remember', 'share', 'person')), CONSTRAINT "chk_memory_suggestions_status" CHECK ("status" IN ('pending', 'deciding', 'added', 'dismissed', 'expired')), CONSTRAINT "pk_memory_suggestions_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_memory_suggestions_pending" ON "memory_suggestions" ("workspace_id", "scope_key", "created_at") WHERE "status" = 'pending'`);
        await queryRunner.query(`CREATE INDEX "idx_memory_suggestions_workspace" ON "memory_suggestions" ("workspace_id", "status", "created_at")`);
        await queryRunner.query(`ALTER TABLE "memory_suggestions" ADD CONSTRAINT "fk_memory_suggestions_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_suggestions" ADD CONSTRAINT "fk_memory_suggestions_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_suggestions" ADD CONSTRAINT "fk_memory_suggestions_asker" FOREIGN KEY ("workspace_id", "asker_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_suggestions" ADD CONSTRAINT "fk_memory_suggestions_decided_by" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "memory_forgotten" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "scope_key" text NOT NULL, "node_id" uuid, "user_id" uuid, "memory_id" text NOT NULL, "fingerprint" text NOT NULL, "section" text NOT NULL, "version_before" integer NOT NULL, "forgotten_by" uuid, "forgotten_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "restored_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_memory_forgotten_section" CHECK ("section" IN ('current', 'past')), CONSTRAINT "pk_memory_forgotten_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_memory_forgotten_fingerprint" ON "memory_forgotten" ("workspace_id", "scope_key", "fingerprint")`);
        await queryRunner.query(`CREATE INDEX "idx_memory_forgotten_memory_id" ON "memory_forgotten" ("workspace_id", "memory_id")`);
        await queryRunner.query(`ALTER TABLE "memory_forgotten" ADD CONSTRAINT "fk_memory_forgotten_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_forgotten" ADD CONSTRAINT "fk_memory_forgotten_forgotten_by" FOREIGN KEY ("forgotten_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "memory_declined" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "scope_key" text NOT NULL, "fingerprint" text NOT NULL, "declined_by" uuid, "declined_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_memory_declined_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_memory_declined_fingerprint" ON "memory_declined" ("workspace_id", "scope_key", "fingerprint")`);
        await queryRunner.query(`ALTER TABLE "memory_declined" ADD CONSTRAINT "fk_memory_declined_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_declined" ADD CONSTRAINT "fk_memory_declined_declined_by" FOREIGN KEY ("declined_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "memory_pending" ("workspace_id" uuid NOT NULL, "key" text NOT NULL, "chat_id" uuid, "task_id" text, "opened_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "fire_at" TIMESTAMP WITH TIME ZONE NOT NULL, "attempts" integer NOT NULL DEFAULT 0, "retry_tomorrow" boolean NOT NULL DEFAULT false, CONSTRAINT "chk_memory_pending_one" CHECK (("chat_id" IS NULL) <> ("task_id" IS NULL)), CONSTRAINT "pk_memory_pending" PRIMARY KEY ("workspace_id", "key"))`);
        await queryRunner.query(`CREATE INDEX "idx_memory_pending_fire_at" ON "memory_pending" ("fire_at")`);
        await queryRunner.query(`ALTER TABLE "memory_pending" ADD CONSTRAINT "fk_memory_pending_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_pending" ADD CONSTRAINT "fk_memory_pending_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "memory_watermarks" ("workspace_id" uuid NOT NULL, "key" text NOT NULL, "chat_id" uuid, "task_id" text, "read_until" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_memory_watermarks" PRIMARY KEY ("workspace_id", "key"))`);
        await queryRunner.query(`ALTER TABLE "memory_watermarks" ADD CONSTRAINT "fk_memory_watermarks_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_watermarks" ADD CONSTRAINT "fk_memory_watermarks_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "memory_extractions" ("id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "team_id" uuid, "chat_id" uuid, "task_id" text, "model" jsonb NOT NULL, "status" text NOT NULL DEFAULT 'answering', "month" date NOT NULL, "included" boolean NOT NULL DEFAULT false, "included_day" date, "worst_cents" numeric(16,4) NOT NULL DEFAULT '0', "held_cents" numeric(16,4) NOT NULL DEFAULT '0', "spent_cents" numeric(16,4) NOT NULL DEFAULT '0', "cost_cents" numeric(16,4), "priced" boolean NOT NULL DEFAULT true, "input_tokens" integer NOT NULL DEFAULT '0', "output_tokens" integer NOT NULL DEFAULT '0', "counts" jsonb NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "settled_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_memory_extractions_status" CHECK ("status" IN ('answering', 'finished', 'failed', 'canceled')), CONSTRAINT "pk_memory_extractions_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_memory_extractions_month_workspace_id" ON "memory_extractions" ("workspace_id", "month")`);
        await queryRunner.query(`CREATE INDEX "idx_memory_extractions_user_day" ON "memory_extractions" ("user_id", "created_at")`);
        await queryRunner.query(`CREATE INDEX "idx_memory_extractions_unsettled" ON "memory_extractions" ("workspace_id", "created_at") WHERE "settled_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "memory_extractions" ADD CONSTRAINT "fk_memory_extractions_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_extractions" ADD CONSTRAINT "fk_memory_extractions_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "memory_notes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "chat_id" uuid, "task_id" text, "run_id" uuid, "memory_id" text, "suggestion_id" uuid, "action" text NOT NULL, "scope" text NOT NULL, "scope_key" text NOT NULL, "team_id" uuid, "project_id" uuid, "user_id" uuid NOT NULL, "text" text, "was" text, "share_to" text, "hidden" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "undone_at" TIMESTAMP WITH TIME ZONE, "undone_by" uuid, CONSTRAINT "chk_memory_notes_action" CHECK ("action" IN ('saved', 'replaced', 'suggested', 'kept_personal')), CONSTRAINT "chk_memory_notes_scope" CHECK ("scope" IN ('workspace', 'team', 'project', 'personal')), CONSTRAINT "pk_memory_notes_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_memory_notes_recent" ON "memory_notes" ("workspace_id", "created_at")`);
        await queryRunner.query(`CREATE INDEX "idx_memory_notes_chat" ON "memory_notes" ("chat_id", "created_at") WHERE "chat_id" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_memory_notes_task" ON "memory_notes" ("workspace_id", "task_id", "created_at") WHERE "task_id" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_memory_notes_memory_id" ON "memory_notes" ("workspace_id", "memory_id")`);
        await queryRunner.query(`ALTER TABLE "memory_notes" ADD CONSTRAINT "fk_memory_notes_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_notes" ADD CONSTRAINT "fk_memory_notes_chat_id" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_notes" ADD CONSTRAINT "fk_memory_notes_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_notes" ADD CONSTRAINT "fk_memory_notes_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "memory_notes" ADD CONSTRAINT "fk_memory_notes_suggestion_id" FOREIGN KEY ("suggestion_id") REFERENCES "memory_suggestions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "memory_settings" ("workspace_id" uuid NOT NULL, "enabled" boolean NOT NULL DEFAULT true, "learn" boolean NOT NULL DEFAULT true, "mode" text NOT NULL DEFAULT 'auto', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_memory_settings_mode" CHECK ("mode" IN ('auto', 'ask')), CONSTRAINT "pk_memory_settings" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`ALTER TABLE "memory_settings" ADD CONSTRAINT "fk_memory_settings_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`CREATE TABLE "team_memory_settings" ("team_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "mode" text NOT NULL DEFAULT 'auto', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_team_memory_settings_mode" CHECK ("mode" IN ('auto', 'ask')), CONSTRAINT "pk_team_memory_settings" PRIMARY KEY ("team_id"))`);
        await queryRunner.query(`ALTER TABLE "team_memory_settings" ADD CONSTRAINT "fk_team_memory_settings_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`CREATE TABLE "member_memory_settings" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "learn_about_me" boolean NOT NULL DEFAULT true, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_member_memory_settings" PRIMARY KEY ("workspace_id", "user_id"))`);
        await queryRunner.query(`ALTER TABLE "member_memory_settings" ADD CONSTRAINT "fk_member_memory_settings_member" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "run_memories" ("run_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "memory_ids" text array NOT NULL DEFAULT '{}', "chars" integer NOT NULL DEFAULT 0, "hidden" boolean NOT NULL DEFAULT false, "roots" uuid array NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_run_memories" PRIMARY KEY ("run_id"))`);
        await queryRunner.query(`ALTER TABLE "run_memories" ADD CONSTRAINT "fk_run_memories_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        for (const table of ['run_memories', 'member_memory_settings', 'team_memory_settings', 'memory_settings', 'memory_notes', 'memory_extractions', 'memory_watermarks', 'memory_pending', 'memory_declined', 'memory_forgotten', 'memory_suggestions', 'workspace_memory', 'memory_facts', 'memory_files']) {
            await queryRunner.query(`DROP TABLE "${table}"`);
        }
    }
}
