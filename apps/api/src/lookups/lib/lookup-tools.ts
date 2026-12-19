// The built-in lookups on the MCP server (contracts/lookups.md, "MCP tools"): each lookup that is
// on and available is a tool of its own, from its catalog entry (@otterflo/lookups): its name,
// title, description and input schema. web_search and web_fetch stay the web tools'. Framework-free.
import type { CallToolResult, McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import { LOOKUPS, type LookupEntry } from '@otterflo/lookups';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';

/** Every lookup the lookup service serves: the catalog's but the web tools. */
export const LOOKUP_ENTRIES: readonly LookupEntry[] = LOOKUPS.filter((entry) => !entry.webTool);
/** Their tool names, for the requests that read lookups (`listsOrCalls`). */
export const LOOKUP_TOOL_NAMES: readonly string[] = LOOKUP_ENTRIES.map((entry) => entry.id);

/** What the tools do for one caller (lib/lookup-toolset.ts). */
export interface LookupToolset {
  /** One call: the answer the agent reads (its own fields, `found`, `nextCursor`, `costCents`, `note`). */
  call(lookup: string, input: Record<string, unknown>): Promise<Record<string, unknown>>;
}

type ZodObjectAny = z.ZodObject<z.ZodRawShape>;
const schemas = new Map<string, ZodObjectAny>();

/**
 * A lookup's input as zod (zod 4's `z.fromJSONSchema`), without its `anyOf` groups: the object, its
 * properties, their bounds and defaults, unknown properties refused. `anyOfProblem` checks the groups.
 */
export function lookupInputSchema(entry: LookupEntry): ZodObjectAny {
  const known = schemas.get(entry.id);
  if (known) return known;
  const { anyOf: _anyOf, ...object } = entry.input;
  const schema = z.fromJSONSchema(object as unknown as Parameters<typeof z.fromJSONSchema>[0]);
  if (!(schema instanceof z.ZodObject)) throw new Error(`The lookup ${entry.id}'s input isn't an object.`);
  schemas.set(entry.id, schema as ZodObjectAny);
  return schema as ZodObjectAny;
}

const given = (value: unknown): boolean => value !== undefined && value !== null && !(typeof value === 'string' && !value.trim()) && !(Array.isArray(value) && !value.length);

/** "Give a title, a company or …": when none of an entry's `anyOf` groups is complete in `input`, else null. */
export function anyOfProblem(entry: LookupEntry, input: Record<string, unknown>): string | null {
  const groups = entry.input.anyOf ?? [];
  if (!groups.length) return null;
  if (groups.some((group) => group.required.every((key) => given(input[key])))) return null;
  const words = groups.map((group) => group.required.join(' with '));
  const list = words.length <= 2 ? words.join(' or ') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;
  return `Give at least one of: ${list}.`;
}

/** Checks an agent's input against its entry: the answer is the input with its defaults filled, or a problem in words. */
export function checkLookupInput(entry: LookupEntry, input: unknown): { input: Record<string, unknown> } | { problem: string } {
  const parsed = lookupInputSchema(entry).safeParse(input ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.length ? `${issue.path.join('.')}: ` : '';
    return { problem: `${path}${issue?.message ?? 'not a valid input'}` };
  }
  const data = parsed.data as Record<string, unknown>;
  const missing = anyOfProblem(entry, data);
  return missing ? { problem: missing } : { input: data };
}

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

async function run(open: () => LookupToolset, lookup: string, args: Record<string, unknown>, onError?: (error: unknown) => void): Promise<CallToolResult> {
  try {
    return { content: [json(await open().call(lookup, args))] };
  } catch (error) {
    // Refusals and failures the agent can act on are tool errors in words, with their code.
    if (error instanceof ToolError) {
      return { isError: true, content: [{ type: 'text', text: error.message }], ...(error.code ? { _meta: { otterflo: { error: error.code } } } : {}) };
    }
    if (error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }], _meta: { otterflo: { error: error.code === 'budget_spent' ? 'budget' : error.code } } };
    onError?.(error);
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

/** Registers each listed lookup (not the web tools) as a tool of its own. */
export function registerLookupTools(server: McpServer, open: () => LookupToolset, tools: Record<string, RegisteredTool>, listed: readonly LookupEntry[], onError?: (error: unknown) => void): void {
  for (const entry of listed) {
    if (entry.webTool) continue;
    tools[entry.id] = server.registerTool(
      entry.id,
      {
        title: entry.title,
        description: entry.description,
        // The object itself (a standard schema), so unknown properties are refused as the catalog says.
        inputSchema: lookupInputSchema(entry),
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      (args: unknown) => run(open, entry.id, (args ?? {}) as Record<string, unknown>, onError),
    );
  }
}
