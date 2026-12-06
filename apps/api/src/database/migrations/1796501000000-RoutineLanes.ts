import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Lanes, keepers and combined copies (contracts/routines.md, "Lanes", "Keeper", "Results" and
 * "Combining copies"): a routine's lanes and keeper (jsonb), how many lane runs go at once, and the
 * routine a copy was combined into (`paused_reason` may be `combined`); `routine_results` holds one
 * row per lane per firing (one per firing for a routine with a keeper and no lanes), with its run
 * and who holds its review. The scheduler reads its queued rows and its deadlines through partial
 * indexes.
 */
export class RoutineLanes1796501000000 implements MigrationInterface {
    name = 'RoutineLanes1796501000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "routines" ADD "lanes" jsonb NOT NULL DEFAULT '[]'`);
        await queryRunner.query(`ALTER TABLE "routines" ADD "keeper" jsonb`);
        await queryRunner.query(`ALTER TABLE "routines" ADD "max_lanes_at_once" integer NOT NULL DEFAULT '3'`);
        await queryRunner.query(`ALTER TABLE "routines" ADD "combined_into_id" uuid`);
        await queryRunner.query(`ALTER TABLE "routines" ADD CONSTRAINT "chk_routines_max_lanes_at_once_between_1_and_10" CHECK ("max_lanes_at_once" BETWEEN 1 AND 10)`);
        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT "chk_r_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov_pl_di"`);
        await queryRunner.query(`ALTER TABLE "routines" ADD CONSTRAINT "chk_r_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov_pl_di_co" CHECK ("paused_reason" IS NULL OR "paused_reason" IN ('manual', 'failures', 'owner_left', 'lost_access', 'taken_over', 'plugin_disconnected', 'combined'))`);
        await queryRunner.query(`ALTER TABLE "routines" ADD CONSTRAINT "fk_routines_combined_into_id" FOREIGN KEY ("combined_into_id") REFERENCES "routines"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "routine_results" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "routine_id" uuid NOT NULL, "firing_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "lane_id" text, "lane_name" text, "position" integer NOT NULL DEFAULT '0', "team_id" uuid, "folder_path" text NOT NULL DEFAULT '', "status" text NOT NULL DEFAULT 'queued', "reason" text, "error" text, "run_id" uuid, "run_status" text, "started_at" TIMESTAMP WITH TIME ZONE, "task_id" text, "keeper_id" uuid, "backup_id" uuid, "holder_id" uuid, "due_at" TIMESTAMP WITH TIME ZONE, "due_checked_at" TIMESTAMP WITH TIME ZONE, "late_at" TIMESTAMP WITH TIME ZONE, "handed_at" TIMESTAMP WITH TIME ZONE, "handed_why" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_routi_resul_handed_why_is_null_or_handed_why_in_away_late" CHECK ("handed_why" IS NULL OR "handed_why" IN ('away', 'late')), CONSTRAINT "chk_r_r_re_is_nu_or_re_in_st_ru_da_li_bu_sp_pa_mi_lo_ac_su" CHECK ("reason" IS NULL OR "reason" IN ('still_running', 'daily_limit', 'budget_spent', 'paused', 'missed', 'lost_access', 'suspended')), CONSTRAINT "chk_r_r_status_in_queued_starti_starte_skippe_failed_to_start" CHECK ("status" IN ('queued', 'starting', 'started', 'skipped', 'failed_to_start')), CONSTRAINT "pk_routine_results_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_routine_results_firing_id_position" ON "routine_results" ("firing_id", "position") `);
        await queryRunner.query(`CREATE INDEX "idx_routine_results_created_at_routine_id" ON "routine_results" ("routine_id", "created_at") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "idx_routine_results_run_id" ON "routine_results" ("run_id") `);
        await queryRunner.query(`CREATE INDEX "idx_routine_results_holder_id" ON "routine_results" ("holder_id") `);
        // The scheduler's reads: results waiting for a free slot, and deadlines it hasn't looked at yet.
        await queryRunner.query(`CREATE INDEX "idx_routine_results_queued" ON "routine_results" ("routine_id", "created_at") WHERE "status" = 'queued'`);
        await queryRunner.query(`CREATE INDEX "idx_routine_results_due" ON "routine_results" ("due_at") WHERE "due_checked_at" IS NULL AND "due_at" IS NOT NULL`);
        await queryRunner.query(`ALTER TABLE "routine_results" ADD CONSTRAINT "fk_routine_results_routine_id" FOREIGN KEY ("routine_id") REFERENCES "routines"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "routine_results" ADD CONSTRAINT "fk_routine_results_firing_id" FOREIGN KEY ("firing_id") REFERENCES "routine_firings"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "routine_results" ADD CONSTRAINT "fk_routine_results_keeper_id" FOREIGN KEY ("keeper_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "routine_results" ADD CONSTRAINT "fk_routine_results_backup_id" FOREIGN KEY ("backup_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "routine_results" ADD CONSTRAINT "fk_routine_results_holder_id" FOREIGN KEY ("holder_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "routine_results"`);
        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT "fk_routines_combined_into_id"`);
        await queryRunner.query(`UPDATE "routines" SET "paused_reason" = 'manual' WHERE "paused_reason" = 'combined'`);
        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT "chk_r_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov_pl_di_co"`);
        await queryRunner.query(`ALTER TABLE "routines" ADD CONSTRAINT "chk_r_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov_pl_di" CHECK ("paused_reason" IS NULL OR "paused_reason" IN ('manual', 'failures', 'owner_left', 'lost_access', 'taken_over', 'plugin_disconnected'))`);
        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT "chk_routines_max_lanes_at_once_between_1_and_10"`);
        await queryRunner.query(`ALTER TABLE "routines" DROP COLUMN "combined_into_id"`);
        await queryRunner.query(`ALTER TABLE "routines" DROP COLUMN "max_lanes_at_once"`);
        await queryRunner.query(`ALTER TABLE "routines" DROP COLUMN "keeper"`);
        await queryRunner.query(`ALTER TABLE "routines" DROP COLUMN "lanes"`);
    }

}
