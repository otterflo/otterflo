import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Automations are called routines now (contracts/routines.md), everywhere and with no aliases.
 * Renames what migration 1795380000500 made, keeping every row: the five tables, their
 * `automation_id` columns and `runs.automation_id` (now `routine_id`), and their primary keys,
 * foreign keys, unique and check constraints and indexes, under the names the naming strategy
 * gives the new tables (src/database/lib/naming-strategy.ts). On Postgres 18 the NOT NULL
 * constraints have names too (`automations_name_not_null`); they follow.
 *
 * Stored values that name automations change with them:
 * - `tool_rules` and `approvals`: the tools `list_automations`, `create_automation` and
 *   `update_automation` are `list_routines`, `create_routine` and `update_routine`, so a rule a
 *   workspace or a person set (Off, say) still applies, and Always allow saves the right tool. A
 *   rule already stored for a new name (any name was accepted) gives way to the old name's, which
 *   was the one in effect.
 * - `chat_messages.author_agent`: the agent id a routine's messages carry, `automation`, is
 *   `routine`.
 * - `run_events`: the run that `run.started` stored has `routineId` for `automationId`.
 * - `routines.action`: a task action's title and description templates say `{{routine}}` for
 *   `{{automation}}` (its name), which would otherwise stay as written.
 * - `routine_notices.message`: the two Inbox sentences that said "automation".
 *
 * Left as they were: what the storage service recorded (its versions' and change events' authors,
 * and the API's copies of them in `activity` and `task_index`), and what agents were told and
 * answered (chat messages' and runs' text). Webhook secrets stay sealed as they are: their key's
 * info string still says automation (src/routines/lib/webhook-secret-crypto.ts).
 */
const TABLES: Array<[string, string]> = [
    ["automations", "routines"],
    ["automation_firings", "routine_firings"],
    ["automation_pending", "routine_pending"],
    ["automation_notices", "routine_notices"],
    ["automation_notice_done", "routine_notice_done"],
];

/** Table (by its new name), then the column's old and new names. */
const COLUMNS: Array<[string, string, string]> = [
    ["routine_firings", "automation_id", "routine_id"],
    ["routine_pending", "automation_id", "routine_id"],
    ["routine_notices", "automation_id", "routine_id"],
    ["runs", "automation_id", "routine_id"],
];

/** Table (by its new name), then the constraint's old and new names. Renaming a primary key or a unique constraint renames its index too. */
const CONSTRAINTS: Array<[string, string, string]> = [
    ["routines", "pk_automations_id", "pk_routines_id"],
    ["routines", "chk_automations_state_in_active_paused", "chk_routines_state_in_active_paused"],
    ["routines", "chk_a_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov", "chk_r_pa_re_is_nu_or_pa_re_in_ma_fa_ow_le_lo_ac_ta_ov"],
    ["routines", "chk_automa_mode_in_ask_before_changes_accept_edits_full_access", "chk_routin_mode_in_ask_before_changes_accept_edits_full_access"],
    ["routines", "chk_automations_max_runs_per_day_between_1_and_288", "chk_routines_max_runs_per_day_between_1_and_288"],
    ["routines", "fk_automations_workspace_id", "fk_routines_workspace_id"],
    ["routines", "fk_automations_team_id", "fk_routines_team_id"],
    ["routines", "fk_automations_owner_id", "fk_routines_owner_id"],
    ["routines", "fk_automations_paused_by", "fk_routines_paused_by"],
    ["routines", "fk_automations_chat_id", "fk_routines_chat_id"],
    ["routine_firings", "pk_automation_firings_id", "pk_routine_firings_id"],
    ["routine_firings", "uq_automation_firings_automation_id_scheduled_for_trigger_id", "uq_routine_firings_routine_id_scheduled_for_trigger_id"],
    ["routine_firings", "chk_autom_firin_trigger_kind_in_schedule_event_webhook_manual", "chk_routi_firin_trigger_kind_in_schedule_event_webhook_manual"],
    ["routine_firings", "chk_aut_fir_status_in_starting_started_skipped_failed_to_start", "chk_rou_fir_status_in_starting_started_skipped_failed_to_start"],
    ["routine_firings", "chk_a_f_re_is_nu_or_re_in_st_ru_da_li_bu_sp_pa_mi_lo_ac", "chk_r_f_re_is_nu_or_re_in_st_ru_da_li_bu_sp_pa_mi_lo_ac"],
    ["routine_firings", "fk_automation_firings_automation_id", "fk_routine_firings_routine_id"],
    ["routine_firings", "fk_automation_firings_by_user_id", "fk_routine_firings_by_user_id"],
    ["routine_pending", "pk_automation_pending_automation_id", "pk_routine_pending_routine_id"],
    ["routine_pending", "fk_automation_pending_automation_id", "fk_routine_pending_routine_id"],
    ["routine_notices", "pk_automation_notices_id", "pk_routine_notices_id"],
    ["routine_notices", "chk_a_n_reaso_in_manua_failu_owner_left_lost_acces_taken_over", "chk_r_n_reaso_in_manua_failu_owner_left_lost_acces_taken_over"],
    ["routine_notices", "fk_automation_notices_workspace_id", "fk_routine_notices_workspace_id"],
    ["routine_notices", "fk_automation_notices_automation_id", "fk_routine_notices_routine_id"],
    ["routine_notices", "fk_automation_notices_recipient_id", "fk_routine_notices_recipient_id"],
    ["routine_notice_done", "pk_automation_notice_done_notice_id_user_id", "pk_routine_notice_done_notice_id_user_id"],
    ["routine_notice_done", "fk_automation_notice_done_notice_id", "fk_routine_notice_done_notice_id"],
    ["routine_notice_done", "fk_automation_notice_done_user_id", "fk_routine_notice_done_user_id"],
];

/** Indexes that aren't a constraint's: old and new names. */
const INDEXES: Array<[string, string]> = [
    ["idx_automations_team_id", "idx_routines_team_id"],
    ["idx_automations_owner_id", "idx_routines_owner_id"],
    ["idx_automations_hook_id", "idx_routines_hook_id"],
    ["idx_automations_name_workspace_id", "idx_routines_name_workspace_id"],
    ["idx_automations_next_run_at_active", "idx_routines_next_run_at_active"],
    ["idx_automation_firings_run_id", "idx_routine_firings_run_id"],
    ["idx_automation_firings_automation_id_created_at", "idx_routine_firings_created_at_routine_id"],
    ["idx_automation_firings_created_at_starting", "idx_routine_firings_created_at_starting"],
    ["idx_automation_pending_fire_at", "idx_routine_pending_fire_at"],
    ["idx_automation_notices_automation_id", "idx_routine_notices_routine_id"],
    ["idx_automation_notices_created_at_workspace_id", "idx_routine_notices_created_at_workspace_id"],
    ["idx_runs_automation_id_created_at", "idx_runs_routine_id_created_at"],
];

const TOOLS: Array<[string, string]> = [
    ["list_automations", "list_routines"],
    ["create_automation", "create_routine"],
    ["update_automation", "update_routine"],
];

const OWNER_TOOK_OVER = [" took over this automation. It is paused until they resume it.", " took over this routine. It is paused until they resume it."];
const FOLDER_GONE = [
    "Paused: the automation's project folder is gone. Move it to another folder, then resume it.",
    "Paused: the routine's project folder is gone. Move it to another folder, then resume it.",
];

const quoted = (value: string) => `'${value.replace(/'/g, "''")}'`;
const pairs = (list: Array<[string, string]>, flip: boolean) =>
    list.map(([from, to]) => (flip ? `(${quoted(to)}, ${quoted(from)})` : `(${quoted(from)}, ${quoted(to)})`)).join(", ");

export class RenameAutomationsToRoutines1795400000100 implements MigrationInterface {
    name = 'RenameAutomationsToRoutines1795400000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        for (const [from, to] of TABLES) await queryRunner.query(`ALTER TABLE "${from}" RENAME TO "${to}"`);
        for (const [table, from, to] of COLUMNS) await queryRunner.query(`ALTER TABLE "${table}" RENAME COLUMN "${from}" TO "${to}"`);
        for (const [table, from, to] of CONSTRAINTS) await queryRunner.query(`ALTER TABLE "${table}" RENAME CONSTRAINT "${from}" TO "${to}"`);
        for (const [from, to] of INDEXES) await queryRunner.query(`ALTER INDEX "public"."${from}" RENAME TO "${to}"`);
        await this.renameNotNulls(queryRunner, TABLES.map(([, to]) => to), "automation", "routine");
        await this.renameValues(queryRunner, false);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await this.renameValues(queryRunner, true);
        await this.renameNotNulls(queryRunner, TABLES.map(([, to]) => to), "routine", "automation");
        for (const [from, to] of [...INDEXES].reverse()) await queryRunner.query(`ALTER INDEX "public"."${to}" RENAME TO "${from}"`);
        for (const [table, from, to] of [...CONSTRAINTS].reverse()) await queryRunner.query(`ALTER TABLE "${table}" RENAME CONSTRAINT "${to}" TO "${from}"`);
        for (const [table, from, to] of [...COLUMNS].reverse()) await queryRunner.query(`ALTER TABLE "${table}" RENAME COLUMN "${to}" TO "${from}"`);
        for (const [from, to] of [...TABLES].reverse()) await queryRunner.query(`ALTER TABLE "${to}" RENAME TO "${from}"`);
    }

    /**
     * Postgres 18 names NOT NULL constraints after the table and column they were made with
     * (`automation_firings_automation_id_not_null`). Earlier versions keep none in pg_constraint,
     * and then there is nothing to rename.
     */
    private async renameNotNulls(queryRunner: QueryRunner, tables: string[], from: string, to: string): Promise<void> {
        await queryRunner.query(`
            DO $$
            DECLARE item record;
            BEGIN
              FOR item IN
                SELECT c.conrelid::regclass AS tbl, c.conname FROM pg_constraint c
                WHERE c.contype = 'n' AND c.conname LIKE ${quoted(`${from}%`)}
                  AND c.conrelid IN (${tables.map((table) => `${quoted(`public.${table}`)}::regclass`).join(", ")})
              LOOP
                EXECUTE format('ALTER TABLE %s RENAME CONSTRAINT %I TO %I', item.tbl, item.conname, replace(item.conname, ${quoted(from)}, ${quoted(to)}));
              END LOOP;
            END $$`);
    }

    private async renameValues(queryRunner: QueryRunner, back: boolean): Promise<void> {
        const tools = pairs(TOOLS, back);
        // A rule stored for the name being taken (an unknown tool until now) gives way to the one in effect.
        await queryRunner.query(
            `DELETE FROM "tool_rules" taken USING "tool_rules" kept, (VALUES ${tools}) AS names("from", "to")
             WHERE kept."tool" = names."from" AND taken."tool" = names."to"
               AND taken."workspace_id" = kept."workspace_id" AND taken."user_id" IS NOT DISTINCT FROM kept."user_id"`,
        );
        await queryRunner.query(`UPDATE "tool_rules" r SET "tool" = names."to" FROM (VALUES ${tools}) AS names("from", "to") WHERE r."tool" = names."from"`);
        await queryRunner.query(`UPDATE "approvals" a SET "tool" = names."to" FROM (VALUES ${tools}) AS names("from", "to") WHERE a."tool" = names."from"`);

        const [agentFrom, agentTo] = back ? ["routine", "automation"] : ["automation", "routine"];
        await queryRunner.query(
            `UPDATE "chat_messages" SET "author_agent" = jsonb_set("author_agent", '{id}', to_jsonb($2::text)) WHERE "author_agent"->>'id' = $1`,
            [agentFrom, agentTo],
        );

        const [keyFrom, keyTo] = back ? ["routineId", "automationId"] : ["automationId", "routineId"];
        await queryRunner.query(
            `UPDATE "run_events" SET "data" = jsonb_set("data" #- ARRAY['run', $1::text], ARRAY['run', $2::text], "data"->'run'->$1::text)
             WHERE "type" = 'run.started' AND jsonb_typeof("data"->'run') = 'object' AND ("data"->'run') ? $1::text`,
            [keyFrom, keyTo],
        );

        // Both ways, what follows runs while the tables have their new names: after the renames
        // going up, before them going down.

        // Placeholders are matched as renderTemplate matches them (src/routines/lib/trigger-text.ts):
        // any letter case, spaces inside the braces.
        const [placeholderFrom, placeholderTo] = back ? ["routine", "automation"] : ["automation", "routine"];
        for (const field of ["title", "description"]) {
            await queryRunner.query(
                `UPDATE "routines" SET "action" = jsonb_set("action", ARRAY[$1::text], to_jsonb(regexp_replace("action"->>$1::text, $2, $3, 'gi')))
                 WHERE "action"->>'kind' = 'task' AND "action"->>$1::text ~* $2`,
                [field, `\\{\\{(\\s*)${placeholderFrom}(\\s*)\\}\\}`, `{{\\1${placeholderTo}\\2}}`],
            );
        }

        const [tookFrom, tookTo] = back ? [OWNER_TOOK_OVER[1], OWNER_TOOK_OVER[0]] : OWNER_TOOK_OVER;
        await queryRunner.query(
            `UPDATE "routine_notices" SET "message" = left("message", length("message") - length($1)) || $2 WHERE "reason" = 'taken_over' AND right("message", length($1)) = $1`,
            [tookFrom, tookTo],
        );
        const [goneFrom, goneTo] = back ? [FOLDER_GONE[1], FOLDER_GONE[0]] : FOLDER_GONE;
        await queryRunner.query(`UPDATE "routine_notices" SET "message" = $2 WHERE "reason" = 'lost_access' AND "message" = $1`, [goneFrom, goneTo]);
    }

}
