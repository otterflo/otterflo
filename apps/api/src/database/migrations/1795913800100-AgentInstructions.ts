import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Agent instructions (contracts/agents-anywhere.md, "Instructions"): `agent_instructions`, every
 * version of the workspace's layer and of each person's own (a team's is its folder's AGENTS.md,
 * in storage), and `instruction_requests`, agents' changes to the workspace's or a team's layer
 * waiting for an owner or admin.
 */
export class AgentInstructions1795913800100 implements MigrationInterface {
    name = 'AgentInstructions1795913800100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "agent_instructions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "scope" text NOT NULL, "user_id" uuid, "version" integer NOT NULL, "content" text NOT NULL, "reason" text, "restored_from" integer, "created_by" uuid, "created_by_name" text NOT NULL, "agent" jsonb, "device" text, "run_id" uuid, "connection_id" uuid, "approved_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_agent_instructions_version_0" CHECK ("version" > 0), CONSTRAINT "chk_agent_instructions_owner" CHECK (("scope" = 'workspace' AND "user_id" IS NULL) OR ("scope" = 'personal' AND "user_id" IS NOT NULL)), CONSTRAINT "chk_agent_instructions_scope_in_workspace_personal" CHECK ("scope" IN ('workspace', 'personal')), CONSTRAINT "pk_agent_instructions_id" PRIMARY KEY ("id"))`);
        // One row per layer and version; the workspace's layer has no user.
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_agent_instructions_layer_version" ON "agent_instructions" ("workspace_id", "scope", COALESCE("user_id", '00000000-0000-0000-0000-000000000000'::uuid), "version")`);
        await queryRunner.query(`CREATE TABLE "instruction_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "asked_by" uuid NOT NULL, "scope" text NOT NULL, "team_id" uuid, "change" jsonb NOT NULL, "base_version" integer NOT NULL, "diff" text NOT NULL, "reason" text NOT NULL, "agent" jsonb, "device" text, "run_id" uuid, "connection_id" uuid, "status" text NOT NULL DEFAULT 'pending', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "decided_by" uuid, "decided_at" TIMESTAMP WITH TIME ZONE, "message" text, "applied_version" integer, "done_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_ins_req_status_in_pending_deciding_approved_denied_expired" CHECK ("status" IN ('pending', 'deciding', 'approved', 'denied', 'expired')), CONSTRAINT "chk_instruction_requests_team" CHECK (("scope" = 'workspace' AND "team_id" IS NULL) OR ("scope" = 'team' AND "team_id" IS NOT NULL)), CONSTRAINT "chk_instruction_requests_scope_in_workspace_team" CHECK ("scope" IN ('workspace', 'team')), CONSTRAINT "pk_instruction_requests_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_instruction_requests_asked_by" ON "instruction_requests"  ("asked_by", "created_at") `);
        await queryRunner.query(`CREATE INDEX "idx_instruction_requests_workspace_status" ON "instruction_requests"  ("workspace_id", "status") `);
        await queryRunner.query(`ALTER TABLE "agent_instructions" ADD CONSTRAINT "fk_agent_instructions_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "agent_instructions" ADD CONSTRAINT "fk_agent_instructions_user_id_workspace_id" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "agent_instructions" ADD CONSTRAINT "fk_agent_instructions_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "agent_instructions" ADD CONSTRAINT "fk_agent_instructions_approved_by" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "instruction_requests" ADD CONSTRAINT "fk_instruction_requests_asked_by_workspace_id" FOREIGN KEY ("workspace_id", "asked_by") REFERENCES "workspace_members"("workspace_id","user_id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "instruction_requests" ADD CONSTRAINT "fk_instruction_requests_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "instruction_requests" ADD CONSTRAINT "fk_instruction_requests_decided_by" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "instruction_requests" DROP CONSTRAINT "fk_instruction_requests_decided_by"`);
        await queryRunner.query(`ALTER TABLE "instruction_requests" DROP CONSTRAINT "fk_instruction_requests_team_id"`);
        await queryRunner.query(`ALTER TABLE "instruction_requests" DROP CONSTRAINT "fk_instruction_requests_asked_by_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "agent_instructions" DROP CONSTRAINT "fk_agent_instructions_approved_by"`);
        await queryRunner.query(`ALTER TABLE "agent_instructions" DROP CONSTRAINT "fk_agent_instructions_created_by"`);
        await queryRunner.query(`ALTER TABLE "agent_instructions" DROP CONSTRAINT "fk_agent_instructions_user_id_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "agent_instructions" DROP CONSTRAINT "fk_agent_instructions_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_instruction_requests_workspace_status"`);
        await queryRunner.query(`DROP INDEX "public"."idx_instruction_requests_asked_by"`);
        await queryRunner.query(`DROP TABLE "instruction_requests"`);
        await queryRunner.query(`DROP INDEX "public"."uq_agent_instructions_layer_version"`);
        await queryRunner.query(`DROP TABLE "agent_instructions"`);
    }

}
