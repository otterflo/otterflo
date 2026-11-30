import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Run locations (contracts/run-locations.md, stream 1): each person's run order (with the personal
 * places it has seen, so a new Mac or server joins it once and a removed one stays out), the workspace's
 * bounds on where runs go, and where each placed run went (`run_placements`: its location, the
 * fallback that sent it elsewhere, the run a move started it from, what it waits for). Runners gain
 * `kind` (`workspace`, `mac` or `server`; null keeps today's meaning: a workspace runner without a
 * person, a Mac with one) and `members` (a team server members may send runs to).
 */
export class RunLocations1795913700100 implements MigrationInterface {
    name = 'RunLocations1795913700100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "run_orders" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "places" jsonb NOT NULL, "when_it_costs" text NOT NULL DEFAULT 'wait', "when_away" text NOT NULL DEFAULT 'move', "move_after_seconds" integer NOT NULL DEFAULT 120, "known" jsonb NOT NULL DEFAULT '[]', "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_run_orders_when_it_costs" CHECK ("when_it_costs" IN ('wait', 'ask', 'allow')), CONSTRAINT "chk_run_orders_when_away" CHECK ("when_away" IN ('move', 'ask', 'wait')), CONSTRAINT "chk_run_orders_move_after_seconds" CHECK ("move_after_seconds" BETWEEN 60 AND 1800), CONSTRAINT "pk_run_orders_workspace_id_user_id" PRIMARY KEY ("workspace_id", "user_id"))`);
        await queryRunner.query(`ALTER TABLE "run_orders" ADD CONSTRAINT "fk_run_orders_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "run_orders" ADD CONSTRAINT "fk_run_orders_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`CREATE TABLE "workspace_run_locations" ("workspace_id" uuid NOT NULL, "allow" jsonb NOT NULL DEFAULT '{}', "keys_fallback" text NOT NULL DEFAULT 'within_budget', "otterflo_starts" jsonb NOT NULL DEFAULT '{}', "default_order" jsonb, "updated_by" uuid, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_workspace_run_locations_keys_fallback" CHECK ("keys_fallback" IN ('within_budget', 'never')), CONSTRAINT "pk_workspace_run_locations_workspace_id" PRIMARY KEY ("workspace_id"))`);
        await queryRunner.query(`ALTER TABLE "workspace_run_locations" ADD CONSTRAINT "fk_workspace_run_locations_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`CREATE TABLE "run_placements" ("run_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "auto" boolean NOT NULL DEFAULT false, "personal" boolean NOT NULL DEFAULT true, "location" jsonb NOT NULL, "fallback" jsonb, "moved_from" uuid, "waiting" jsonb, "kept_waiting_at" TIMESTAMP WITH TIME ZONE, "ask" boolean NOT NULL DEFAULT false, "reroutes" integer NOT NULL DEFAULT 0, "placed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_run_placements_run_id" PRIMARY KEY ("run_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_run_placements_workspace_id_user_id" ON "run_placements" ("workspace_id", "user_id") `);
        // The sweep's and the Inbox's rows: runs still waiting or placed by the walk.
        await queryRunner.query(`CREATE INDEX "idx_run_placements_waiting" ON "run_placements" ("user_id") WHERE "waiting" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "run_placements" ADD CONSTRAINT "fk_run_placements_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "runners" ADD "kind" text`);
        await queryRunner.query(`ALTER TABLE "runners" ADD CONSTRAINT "chk_runners_kind" CHECK ("kind" IS NULL OR "kind" IN ('workspace', 'mac', 'server'))`);
        await queryRunner.query(`ALTER TABLE "runners" ADD "members" boolean NOT NULL DEFAULT false`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "runners" DROP COLUMN "members"`);
        await queryRunner.query(`ALTER TABLE "runners" DROP CONSTRAINT "chk_runners_kind"`);
        await queryRunner.query(`ALTER TABLE "runners" DROP COLUMN "kind"`);
        await queryRunner.query(`ALTER TABLE "run_placements" DROP CONSTRAINT "fk_run_placements_run_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_run_placements_waiting"`);
        await queryRunner.query(`DROP INDEX "public"."idx_run_placements_workspace_id_user_id"`);
        await queryRunner.query(`DROP TABLE "run_placements"`);
        await queryRunner.query(`ALTER TABLE "workspace_run_locations" DROP CONSTRAINT "fk_workspace_run_locations_workspace_id"`);
        await queryRunner.query(`DROP TABLE "workspace_run_locations"`);
        await queryRunner.query(`ALTER TABLE "run_orders" DROP CONSTRAINT "fk_run_orders_user_id"`);
        await queryRunner.query(`ALTER TABLE "run_orders" DROP CONSTRAINT "fk_run_orders_workspace_id"`);
        await queryRunner.query(`DROP TABLE "run_orders"`);
    }

}
