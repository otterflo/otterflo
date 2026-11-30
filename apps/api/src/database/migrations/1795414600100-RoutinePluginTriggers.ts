import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Routines that start on plugin events (contracts/routines.md, "Plugin"): a trigger's kind may be
 * `plugin` (in `routines.triggers`, jsonb), so a firing's may be too, with its events in
 * `routine_firings.plugin`; each routine's open window of plugin events is a row of
 * `routine_plugin_pending`, which the scheduler closes in one firing.
 */
export class RoutinePluginTriggers1795414600100 implements MigrationInterface {
    name = 'RoutinePluginTriggers1795414600100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "routine_plugin_pending" ("routine_id" uuid NOT NULL, "opened_at" TIMESTAMP WITH TIME ZONE NOT NULL, "fire_at" TIMESTAMP WITH TIME ZONE NOT NULL, "events" jsonb NOT NULL DEFAULT '[]', "total" integer NOT NULL DEFAULT '0', CONSTRAINT "pk_routine_plugin_pending_routine_id" PRIMARY KEY ("routine_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_routine_plugin_pending_fire_at" ON "routine_plugin_pending"  ("fire_at") `);
        await queryRunner.query(`ALTER TABLE "routine_plugin_pending" ADD CONSTRAINT "fk_routine_plugin_pending_routine_id" FOREIGN KEY ("routine_id") REFERENCES "routines"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "routine_firings" ADD "plugin" jsonb`);
        await queryRunner.query(`ALTER TABLE "routine_firings" DROP CONSTRAINT "chk_ro_fi_trigger_kind_in_schedule_event_webhook_manual_github"`);
        await queryRunner.query(`ALTER TABLE "routine_firings" ADD CONSTRAINT "chk_r_f_trigg_kind_in_sched_event_webho_manua_githu_plugi" CHECK ("trigger_kind" IN ('schedule', 'event', 'webhook', 'manual', 'github', 'plugin'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM "routine_firings" WHERE "trigger_kind" = 'plugin'`);
        await queryRunner.query(`ALTER TABLE "routine_firings" DROP CONSTRAINT "chk_r_f_trigg_kind_in_sched_event_webho_manua_githu_plugi"`);
        await queryRunner.query(`ALTER TABLE "routine_firings" ADD CONSTRAINT "chk_ro_fi_trigger_kind_in_schedule_event_webhook_manual_github" CHECK ("trigger_kind" IN ('schedule', 'event', 'webhook', 'manual', 'github'))`);
        await queryRunner.query(`ALTER TABLE "routine_firings" DROP COLUMN "plugin"`);
        await queryRunner.query(`DROP TABLE "routine_plugin_pending"`);
        await queryRunner.query(`UPDATE "routines" SET "triggers" = COALESCE((SELECT jsonb_agg(t) FROM jsonb_array_elements("triggers") t WHERE t->>'kind' <> 'plugin'), '[]'::jsonb) WHERE "triggers" @> '[{"kind": "plugin"}]'::jsonb`);
    }

}
