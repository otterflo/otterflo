// What a run had read from the outside world before it changed a skill (contracts/skills.md,
// "Decided" R7 and B7): a web page, a search, an app account's data. Framework-free: callers pass
// their own query function.
import { LOOKUPS } from '@otterflo/lookups';

/** The built-in lookups (contracts/lookups.md): every one reads the public web or a data source. */
const LOOKUP_IDS = LOOKUPS.filter((entry) => !entry.webTool).map((entry) => entry.id);

/** Steps that bring the outside world into a run, by tool name (lower case). */
export const OUTSIDE_TOOLS = [
  'webfetch',
  'websearch',
  'web_fetch',
  'web_search',
  // Otterflo's own web tools as agents name them (contracts/web-tools.md): with their MCP prefix, and OpenCode's.
  'mcp__otterflo__web_fetch',
  'mcp__otterflo__web_search',
  'otterflo_web_fetch',
  'otterflo_web_search',
  'fetch',
  'run_plugin_api',
  'get_plugin_result',
  // The built-in lookups, as agents name them: plain, with the MCP prefix, and OpenCode's.
  ...LOOKUP_IDS,
  ...LOOKUP_IDS.map((id) => `mcp__otterflo__${id}`),
  ...LOOKUP_IDS.map((id) => `otterflo_${id}`),
];

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

/** The words for what was read, for a card or a hold: "reading a web page". */
export function outsideWords(tool: string): string {
  if (tool.includes('plugin')) return 'reading an app account';
  if (LOOKUP_IDS.some((id) => tool === id || tool.endsWith(`_${id}`))) return 'using a built-in lookup';
  return tool.includes('search') ? 'searching the web' : 'reading a web page';
}

/**
 * What `runId`'s agent may still have in its context from the outside world, in words, or null:
 * a step of the run itself, or of an earlier turn it carries on from (its session's runs, the
 * chat's earlier runs, whose turns a session reloads, and the other runs of its swarm, whose lead
 * hands them what it read), or a use of an imported skill the scan warned about or held. A step
 * in another run counts because its text can still steer this one.
 */
export async function outsideReadOf(query: Query, runId: string): Promise<string | null> {
  const steps = (await query(
    `SELECT lower(e."data"->'tool'->>'name') AS "tool"
       FROM "runs" r
       JOIN "runs" o ON o."workspace_id" = r."workspace_id" AND (
            o."id" = r."id"
         OR (r."session_id" IS NOT NULL AND o."session_id" = r."session_id" AND o."created_at" <= r."created_at")
         OR (r."chat_id" IS NOT NULL AND o."chat_id" = r."chat_id" AND o."created_at" <= r."created_at")
         OR (r."root_run_id" IS NOT NULL AND (o."id" = r."root_run_id" OR o."root_run_id" = r."root_run_id")))
       JOIN "run_events" e ON e."run_id" = o."id"
      WHERE r."id" = $1 AND e."type" = 'step.started' AND lower(e."data"->'tool'->>'name') = ANY($2::text[])
      LIMIT 1`,
    [runId, OUTSIDE_TOOLS],
  )) as Array<{ tool: string }>;
  if (steps[0]) return outsideWords(steps[0].tool);
  // Imports are scanned strictly, so they end held or passed: a held one turned on anyway counts.
  const imported = (await query(
    `SELECT 1 FROM "skill_uses" u JOIN "skill_sources" s ON s."skill_id" = u."skill_id"
      WHERE u."run_id" = $1 AND s."kind" = 'import' AND s."scan"->>'status' IN ('warned', 'held') LIMIT 1`,
    [runId],
  )) as unknown[];
  return imported.length ? 'using an imported skill' : null;
}
