import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Auto by default (contracts/agent-runs.md, "Run modes", decided 2026-12-08): a new run mode,
 * `auto`, between Accept edits and Full access, is the default for runs, routines and connected
 * agents, and the changes that can be undone run without asking.
 *
 * What was saved at the old defaults moves to the new ones, and what someone chose stays:
 * - Routines and connected agents still in Ask before changes, the old default nobody picked
 *   (the routine form defaulted to it, and a connection's consent has no picker), go to Auto,
 *   unless their workspace caps runs below Auto.
 * - Tool rules saved as Ask for the tools that became Auto, the workspace's and people's own: the
 *   Agent rules page saved the default as an explicit rule. Off, Allowed and every `*` rule stay, and
 *   so does an Ask that can't be the old default: the workspace's under a `*` of Allowed, a person's
 *   over a workspace that allows the tool.
 * - Plugin accounts' Ask for drafts and organizing, the old default, goes; every other rule stays.
 *
 * Every row it changes is written to `auto_default_changes` (what, which row, before and after),
 * which `down` reads to put them back. It is safe to run again: a second run finds nothing at the
 * old values and changes nothing.
 */
export class AutoByDefault1796605000000 implements MigrationInterface {
    name = 'AutoByDefault1796605000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // The new mode in every mode column's check, and the new default.
        await queryRunner.query(`ALTER TABLE "agent_connections" DROP CONSTRAINT IF EXISTS "chk_ag_co_mode_in_ask_before_changes_accept_edits_full_access"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP CONSTRAINT IF EXISTS "chk_a_s_ma_ru_mo_is_nu_or_ma_ru_mo_in_as_be_ch_ac_ed_fu_ac"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT IF EXISTS "chk_runs_mode_in_ask_before_changes_accept_edits_full_access"`);
        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT IF EXISTS "chk_routin_mode_in_ask_before_changes_accept_edits_full_access"`);
        await queryRunner.query(`ALTER TABLE "swarm_helpers" DROP CONSTRAINT IF EXISTS "chk_sw_he_mode_in_ask_before_changes_accept_edits_full_access"`);
        await queryRunner.query(`ALTER TABLE "agent_connections" DROP CONSTRAINT IF EXISTS "chk_a_c_mode_in_ask_befor_chang_accep_edits_auto_full_acces"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP CONSTRAINT IF EXISTS "chk_a_s_ma_ru_mo_is_nu_or_ma_ru_mo_in_as_be_ch_ac_ed_au_fu_ac"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT IF EXISTS "chk_r_mode_in_ask_before_changes_accept_edits_auto_full_access"`);
        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT IF EXISTS "chk_r_mode_in_ask_before_changes_accept_edits_auto_full_access"`);
        await queryRunner.query(`ALTER TABLE "swarm_helpers" DROP CONSTRAINT IF EXISTS "chk_s_h_mode_in_ask_befor_chang_accep_edits_auto_full_acces"`);
        await queryRunner.query(`ALTER TABLE "agent_connections" ADD CONSTRAINT "chk_a_c_mode_in_ask_befor_chang_accep_edits_auto_full_acces" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'auto', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD CONSTRAINT "chk_a_s_ma_ru_mo_is_nu_or_ma_ru_mo_in_as_be_ch_ac_ed_au_fu_ac" CHECK ("max_run_mode" IS NULL OR "max_run_mode" IN ('ask_before_changes', 'accept_edits', 'auto', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_r_mode_in_ask_before_changes_accept_edits_auto_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'auto', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "routines" ADD CONSTRAINT "chk_r_mode_in_ask_before_changes_accept_edits_auto_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'auto', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "swarm_helpers" ADD CONSTRAINT "chk_s_h_mode_in_ask_befor_chang_accep_edits_auto_full_acces" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'auto', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "runs" ALTER COLUMN "mode" SET DEFAULT 'auto'`);
        await queryRunner.query(`ALTER TABLE "routines" ALTER COLUMN "mode" SET DEFAULT 'auto'`);
        await queryRunner.query(`ALTER TABLE "agent_connections" ALTER COLUMN "mode" SET DEFAULT 'auto'`);

        // The log of what moved: one row per changed row, read by `down`.
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS "auto_default_changes" ("id" bigserial NOT NULL, "kind" text NOT NULL, "ref" jsonb NOT NULL, "before" jsonb NOT NULL, "after" jsonb, "changed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_auto_default_changes_id" PRIMARY KEY ("id"))`);

        const counts: Record<string, number> = {};
        const logged = async (kind: string, sql: string, params: unknown[] = []) => {
            const rows: Array<{ count: number }> = await queryRunner.query(`WITH changed AS (${sql}) INSERT INTO "auto_default_changes" ("kind", "ref", "before", "after") SELECT $${params.length + 1}, "ref", "before", "after" FROM changed RETURNING 1 AS "count"`, [...params, kind]);
            counts[kind] = rows.length;
        };
        // A workspace that caps runs below Auto keeps its routines and connections where they are.
        const allowsAuto = (alias: string) => `NOT EXISTS (SELECT 1 FROM "agent_settings" s WHERE s."workspace_id" = ${alias}."workspace_id" AND s."max_run_mode" IN ('ask_before_changes', 'accept_edits'))`;
        await logged('routine.mode', `UPDATE "routines" r SET "mode" = 'auto' WHERE r."mode" = 'ask_before_changes' AND ${allowsAuto('r')}
            RETURNING jsonb_build_object('id', r."id", 'workspaceId', r."workspace_id") AS "ref", to_jsonb('ask_before_changes'::text) AS "before", to_jsonb('auto'::text) AS "after"`);
        await logged('agent_connection.mode', `UPDATE "agent_connections" c SET "mode" = 'auto' WHERE c."mode" = 'ask_before_changes' AND ${allowsAuto('c')}
            RETURNING jsonb_build_object('id', c."id", 'workspaceId', c."workspace_id") AS "ref", to_jsonb('ask_before_changes'::text) AS "before", to_jsonb('auto'::text) AS "after"`);
        // The tools that became Auto (AUTO_BY_DEFAULT on that day), and open_pull_request, whose Ask kept its own branch asking.
        // An Ask that can't be the old default stays (security review 2026-12-08): the workspace's own
        // under a `*` of Allowed (with no rule, the tool was Allowed already), and a person's own over a
        // workspace that allows the tool (its rule, else its `*`): someone chose to be asked there.
        await logged('tool_rule', `DELETE FROM "tool_rules" t WHERE t."rule" = 'ask' AND t."tool" = ANY($1::text[])
            AND (
              (t."user_id" IS NULL AND NOT EXISTS (SELECT 1 FROM "tool_rules" s WHERE s."workspace_id" = t."workspace_id" AND s."user_id" IS NULL AND s."tool" = '*' AND s."rule" = 'allowed'))
              OR (t."user_id" IS NOT NULL AND COALESCE(
                (SELECT w."rule" FROM "tool_rules" w WHERE w."workspace_id" = t."workspace_id" AND w."user_id" IS NULL AND w."tool" = t."tool"),
                (SELECT s."rule" FROM "tool_rules" s WHERE s."workspace_id" = t."workspace_id" AND s."user_id" IS NULL AND s."tool" = '*')
              ) IS DISTINCT FROM 'allowed')
            )
            RETURNING jsonb_build_object('id', t."id", 'workspaceId', t."workspace_id", 'userId', t."user_id", 'tool', t."tool") AS "ref", to_jsonb(t."rule") AS "before", NULL::jsonb AS "after"`, [[
            'write_file', 'convert_document', 'restore_version', 'create_task', 'update_task', 'shell', 'edit', 'query_source',
            'start_helpers', 'create_routine', 'update_routine', 'update_instructions', 'comment_on_pull_request', 'open_pull_request',
        ]]);
        for (const ability of ['draft', 'organize']) {
            await logged(`plugin_rule.${ability}`, `UPDATE "plugin_accounts" p SET "rules" = p."rules" - '${ability}' WHERE p."rules" ->> '${ability}' = 'ask'
                RETURNING jsonb_build_object('id', p."id", 'workspaceId', p."workspace_id", 'ability', '${ability}') AS "ref", to_jsonb('ask'::text) AS "before", NULL::jsonb AS "after"`);
        }
        // One line in the deploy's log, whatever the connection's logging: the table has each row.
        console.info(`AutoByDefault moved ${Object.entries(counts).map(([kind, count]) => `${kind}: ${count}`).join(', ')} (each row is in auto_default_changes)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // What up moved, put back from its log.
        await queryRunner.query(`UPDATE "routines" r SET "mode" = 'ask_before_changes' FROM "auto_default_changes" l WHERE l."kind" = 'routine.mode' AND (l."ref" ->> 'id')::uuid = r."id" AND r."mode" = 'auto'`);
        await queryRunner.query(`UPDATE "agent_connections" c SET "mode" = 'ask_before_changes' FROM "auto_default_changes" l WHERE l."kind" = 'agent_connection.mode' AND (l."ref" ->> 'id')::uuid = c."id" AND c."mode" = 'auto'`);
        await queryRunner.query(`INSERT INTO "tool_rules" ("id", "workspace_id", "user_id", "tool", "rule")
            SELECT (l."ref" ->> 'id')::uuid, (l."ref" ->> 'workspaceId')::uuid, NULLIF(l."ref" ->> 'userId', '')::uuid, l."ref" ->> 'tool', 'ask'
            FROM "auto_default_changes" l
            WHERE l."kind" = 'tool_rule'
              AND EXISTS (SELECT 1 FROM "workspaces" w WHERE w."id" = (l."ref" ->> 'workspaceId')::uuid)
              AND (l."ref" ->> 'userId' IS NULL OR EXISTS (SELECT 1 FROM "users" u WHERE u."id" = (l."ref" ->> 'userId')::uuid))
              AND NOT EXISTS (SELECT 1 FROM "tool_rules" t WHERE t."workspace_id" = (l."ref" ->> 'workspaceId')::uuid AND t."tool" = l."ref" ->> 'tool' AND t."user_id" IS NOT DISTINCT FROM NULLIF(l."ref" ->> 'userId', '')::uuid)`);
        await queryRunner.query(`UPDATE "plugin_accounts" p SET "rules" = p."rules" || jsonb_build_object(l."ref" ->> 'ability', 'ask')
            FROM "auto_default_changes" l WHERE l."kind" LIKE 'plugin_rule.%' AND (l."ref" ->> 'id')::uuid = p."id" AND NOT (p."rules" ? (l."ref" ->> 'ability'))`);
        await queryRunner.query(`DROP TABLE IF EXISTS "auto_default_changes"`);

        // No mode is Auto any more: runs, routines and connections ask before changes; a cap of Auto is Accept edits.
        await queryRunner.query(`UPDATE "agent_settings" SET "max_run_mode" = 'accept_edits' WHERE "max_run_mode" = 'auto'`);
        for (const table of ['runs', 'routines', 'agent_connections', 'swarm_helpers']) {
            await queryRunner.query(`UPDATE "${table}" SET "mode" = 'ask_before_changes' WHERE "mode" = 'auto'`);
        }
        await queryRunner.query(`ALTER TABLE "agent_connections" ALTER COLUMN "mode" SET DEFAULT 'ask_before_changes'`);
        await queryRunner.query(`ALTER TABLE "routines" ALTER COLUMN "mode" SET DEFAULT 'ask_before_changes'`);
        await queryRunner.query(`ALTER TABLE "runs" ALTER COLUMN "mode" SET DEFAULT 'ask_before_changes'`);
        await queryRunner.query(`ALTER TABLE "swarm_helpers" DROP CONSTRAINT "chk_s_h_mode_in_ask_befor_chang_accep_edits_auto_full_acces"`);
        await queryRunner.query(`ALTER TABLE "routines" DROP CONSTRAINT "chk_r_mode_in_ask_before_changes_accept_edits_auto_full_access"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP CONSTRAINT "chk_r_mode_in_ask_before_changes_accept_edits_auto_full_access"`);
        await queryRunner.query(`ALTER TABLE "agent_settings" DROP CONSTRAINT "chk_a_s_ma_ru_mo_is_nu_or_ma_ru_mo_in_as_be_ch_ac_ed_au_fu_ac"`);
        await queryRunner.query(`ALTER TABLE "agent_connections" DROP CONSTRAINT "chk_a_c_mode_in_ask_befor_chang_accep_edits_auto_full_acces"`);
        await queryRunner.query(`ALTER TABLE "swarm_helpers" ADD CONSTRAINT "chk_sw_he_mode_in_ask_before_changes_accept_edits_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "routines" ADD CONSTRAINT "chk_routin_mode_in_ask_before_changes_accept_edits_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "runs" ADD CONSTRAINT "chk_runs_mode_in_ask_before_changes_accept_edits_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "agent_settings" ADD CONSTRAINT "chk_a_s_ma_ru_mo_is_nu_or_ma_ru_mo_in_as_be_ch_ac_ed_fu_ac" CHECK ("max_run_mode" IS NULL OR "max_run_mode" IN ('ask_before_changes', 'accept_edits', 'full_access'))`);
        await queryRunner.query(`ALTER TABLE "agent_connections" ADD CONSTRAINT "chk_ag_co_mode_in_ask_before_changes_accept_edits_full_access" CHECK ("mode" IN ('ask_before_changes', 'accept_edits', 'full_access'))`);
    }

}
