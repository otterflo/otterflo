import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Runs that start runs (contracts/agent-swarms.md, "What the API keeps"): `swarms` (one per lead),
 * `swarm_helpers` (one per helper task), `swarm_messages` (a lead's queued messages), and on `runs`
 * the tree (`parent_run_id`, `root_run_id`, `depth`, `swarm_id`), the status `waiting_helpers`,
 * `woken_at` (a woken lead's "queued too long" counts from its wake) and `turn_ended` (the last
 * `turn-ended` and its answer, so a repeat is answered the same). `agent_settings.helpers` holds a
 * workspace's limits changed from the defaults.
 */
export class AgentSwarms1796500000000 implements MigrationInterface {
    name = 'AgentSwarms1796500000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "chk_r_statu_in_queue_runni_waiti_appro_finis_faile_stopp"`);
        await queryRunner.query(`CREATE TABLE "swarms" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "lead_run_id" uuid, "lead_connection_id" uuid, "lead_key_id" uuid, "lead_agent" jsonb NOT NULL, "root_run_id" uuid, "person_id" uuid NOT NULL, "limits" jsonb NOT NULL, "pool" jsonb, "state" text NOT NULL DEFAULT 'active', "wake_until" text, "wake_helpers" jsonb, "waiting_since" TIMESTAMP WITH TIME ZONE, "wake_requested_at" TIMESTAMP WITH TIME ZONE, "turn" integer NOT NULL DEFAULT '0', "wake" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "ended_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_swarms_wake_until_is_null_or_wake_until_in_all_any" CHECK ("wake_until" IS NULL OR "wake_until" IN ('all', 'any')), CONSTRAINT "chk_swarms_state_in_active_ended" CHECK ("state" IN ('active', 'ended')), CONSTRAINT "pk_swarms_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "swarm_helpers" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "swarm_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "task_id" text NOT NULL, "title" text NOT NULL, "task_path" text NOT NULL, "team_id" uuid, "folder" text NOT NULL, "scope" jsonb NOT NULL, "combine" text NOT NULL, "where" text NOT NULL DEFAULT 'lead', "agent" jsonb NOT NULL, "model" jsonb, "mode" text NOT NULL, "slice" jsonb NOT NULL, "state" text NOT NULL DEFAULT 'pending', "attempts" integer NOT NULL DEFAULT '0', "run_ids" uuid array NOT NULL DEFAULT '{}', "run_id" uuid, "position" integer NOT NULL, "next_instruction" text, "result" jsonb, "result_read_at" TIMESTAMP WITH TIME ZONE, "stopped_by" jsonb, "spent" jsonb NOT NULL DEFAULT '{"minutes": 0, "costCents": 0}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "ended_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "uq_swarm_helpers_swarm_id_task_id" UNIQUE ("swarm_id", "task_id"), CONSTRAINT "chk_sw_he_mode_in_ask_before_changes_accept_edits_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'full_access')), CONSTRAINT "chk_swarm_helpers_combine_in_lead_branch_pull_requests" CHECK ("combine" IN ('lead_branch', 'pull_requests')), CONSTRAINT "chk_s_h_stat_in_pend_queu_work_need_pers_fini_fail_stop" CHECK ("state" IN ('pending', 'queued', 'working', 'needs_person', 'finished', 'failed', 'stopped')), CONSTRAINT "pk_swarm_helpers_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_swarm_helpers_position_swarm_id" ON "swarm_helpers"  ("swarm_id", "position") `);
        await queryRunner.query(`CREATE TABLE "swarm_messages" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "helper_id" uuid NOT NULL, "swarm_id" uuid NOT NULL, "text" text NOT NULL, "mode" text NOT NULL DEFAULT 'queue', "from" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "delivered_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_swarm_messages_mode_in_queue_interrupt" CHECK ("mode" IN ('queue', 'interrupt')), CONSTRAINT "pk_swarm_messages_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_swarm_messages_created_at_helper_id" ON "swarm_messages"  ("helper_id", "created_at") `);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD "helpers" jsonb`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "parent_run_id" uuid`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "root_run_id" uuid`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "depth" integer NOT NULL DEFAULT '0'`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "swarm_id" uuid`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "woken_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "turn_ended" jsonb`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_r_stat_in_queu_runn_wait_appr_wait_help_fini_fail_stop" CHECK ("status" IN ('queued', 'running', 'waiting_approval', 'waiting_helpers', 'finished', 'failed', 'stopped'))`);
        await queryRunner.query(`ALTER TABLE "swarms" ADD CONSTRAINT "fk_swarms_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "swarms" ADD CONSTRAINT "fk_swarms_lead_run_id" FOREIGN KEY ("lead_run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "swarms" ADD CONSTRAINT "fk_swarms_person_id" FOREIGN KEY ("person_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "swarm_helpers" ADD CONSTRAINT "fk_swarm_helpers_swarm_id" FOREIGN KEY ("swarm_id") REFERENCES "swarms"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "swarm_messages" ADD CONSTRAINT "fk_swarm_messages_helper_id" FOREIGN KEY ("helper_id") REFERENCES "swarm_helpers"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        // A tree's runs, by its top lead, its swarm and its parent: few runs have them, so partial.
        await queryRunner.query(`CREATE INDEX "idx_runs_root_run_id" ON "runs" ("root_run_id") WHERE "root_run_id" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_runs_swarm_id" ON "runs" ("swarm_id") WHERE "swarm_id" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_runs_parent_run_id" ON "runs" ("parent_run_id") WHERE "parent_run_id" IS NOT NULL`);
        // One swarm per lead run; a local agent's swarms by its connection or key; the active ones, for the sweep.
        await queryRunner.query(`CREATE UNIQUE INDEX "idx_swarms_lead_run_id" ON "swarms" ("lead_run_id") WHERE "lead_run_id" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_swarms_lead_connection_id" ON "swarms" ("lead_connection_id") WHERE "lead_connection_id" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_swarms_lead_key_id" ON "swarms" ("lead_key_id") WHERE "lead_key_id" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_swarms_active" ON "swarms" ("updated_at") WHERE "state" = 'active'`);
        // A helper by its newest run, for the run-ended hook.
        await queryRunner.query(`CREATE INDEX "idx_swarm_helpers_run_id" ON "swarm_helpers" ("run_id") WHERE "run_id" IS NOT NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_swarm_helpers_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_swarms_active"`);
        await queryRunner.query(`DROP INDEX "public"."idx_swarms_lead_key_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_swarms_lead_connection_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_swarms_lead_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_parent_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_swarm_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_runs_root_run_id"`);
        // A lead still waiting can't keep a status the old check refuses: it ends as stopped.
        await queryRunner.query(`UPDATE "runs" SET "status" = 'stopped' WHERE "status" = 'waiting_helpers'`);
        await queryRunner.query(`ALTER TABLE "swarm_messages" DROP CONSTRAINT "fk_swarm_messages_helper_id"`);
        await queryRunner.query(`ALTER TABLE "swarm_helpers" DROP CONSTRAINT "fk_swarm_helpers_swarm_id"`);
        await queryRunner.query(`ALTER TABLE "swarms" DROP CONSTRAINT "fk_swarms_person_id"`);
        await queryRunner.query(`ALTER TABLE "swarms" DROP CONSTRAINT "fk_swarms_lead_run_id"`);
        await queryRunner.query(`ALTER TABLE "swarms" DROP CONSTRAINT "fk_swarms_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "chk_r_stat_in_queu_runn_wait_appr_wait_help_fini_fail_stop"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "turn_ended"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "woken_at"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "swarm_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "depth"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "root_run_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "parent_run_id"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP COLUMN "helpers"`);
        await queryRunner.query(`DROP INDEX "public"."idx_swarm_messages_created_at_helper_id"`);
        await queryRunner.query(`DROP TABLE "swarm_messages"`);
        await queryRunner.query(`DROP INDEX "public"."idx_swarm_helpers_position_swarm_id"`);
        await queryRunner.query(`DROP TABLE "swarm_helpers"`);
        await queryRunner.query(`DROP TABLE "swarms"`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_r_statu_in_queue_runni_waiti_appro_finis_faile_stopp" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'waiting_approval'::text, 'finished'::text, 'failed'::text, 'stopped'::text])))`);
    }

}
