import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Sessions (contracts/agent-runs.md, "Sessions"): a chat or a task plus its person, whose runs
 * share one sandbox, paused between them. `agent_sessions`, since `sessions` is Better Auth's
 * sign-in table. One live session per key (a partial unique index). `runs.session_id` names the
 * session a run works in.
 */
export class AgentSessions1795413311100 implements MigrationInterface {
    name = 'AgentSessions1795413311100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "agent_sessions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "kind" text NOT NULL, "key" text NOT NULL, "chat_id" uuid, "task_id" text, "user_id" uuid NOT NULL, "agent" jsonb NOT NULL, "folder" text, "root_id" uuid, "state" text NOT NULL DEFAULT 'resuming', "sandbox_id" text, "last_run_id" uuid, "last_used_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "ended_at" TIMESTAMP WITH TIME ZONE, "end_reason" text, CONSTRAINT "chk_a_s_en_re_is_nu_or_en_re_in_st_fr_ex_de_ac_lo_fo_ch_sa_lo" CHECK ("end_reason" IS NULL OR "end_reason" IN ('start_fresh', 'expired', 'deleted', 'access_lost', 'folder_changed', 'sandbox_lost')), CONSTRAINT "chk_agent_sessions_state_in_resuming_ready_paused_gone" CHECK ("state" IN ('resuming', 'ready', 'paused', 'gone')), CONSTRAINT "chk_agent_sessions_kind_in_chat_task" CHECK ("kind" IN ('chat', 'task')), CONSTRAINT "pk_agent_sessions_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_agent_sessions_task_id_workspace_id" ON "agent_sessions" ("workspace_id", "task_id") `);
        await queryRunner.query(`CREATE INDEX "idx_agent_sessions_chat_id" ON "agent_sessions" ("chat_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_agent_sessions_key_live" ON "agent_sessions" ("key") WHERE "ended_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" ADD CONSTRAINT "fk_agent_sessions_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" ADD CONSTRAINT "fk_agent_sessions_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "runs" ADD "session_id" uuid`);
        await queryRunner.query(`CREATE INDEX "idx_runs_session_id" ON "runs" ("session_id") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_runs_session_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "session_id"`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" DROP CONSTRAINT "fk_agent_sessions_user_id"`);
        await queryRunner.query(`ALTER TABLE "agent_sessions" DROP CONSTRAINT "fk_agent_sessions_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_agent_sessions_key_live"`);
        await queryRunner.query(`DROP INDEX "public"."idx_agent_sessions_chat_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_agent_sessions_task_id_workspace_id"`);
        await queryRunner.query(`DROP TABLE "agent_sessions"`);
    }

}
