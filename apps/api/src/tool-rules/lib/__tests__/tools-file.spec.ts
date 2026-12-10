import { describe, expect, it } from 'vitest';
import { BINARY_MEDIA_TYPES, MAX_BASE64_BYTES } from '../../../mcp/lib/file-bytes.js';
import { MCP_BODY_LIMIT } from '../../../mcp/lib/mcp-body.js';
import { TEXT_MEDIA_TYPES } from '../../../mcp/lib/paths.js';
import { macRules, runRules } from '../../../runs/lib/run-modes.js';
import { SANDBOX_FILE_TOOLS, SANDBOX_PATH_ARGS } from '../../../sharing/lib/step-places.js';
import type { ToolRuleValue } from '../../entities/tool-rule.entity.js';
import { defaultRule, offeredToRuns, rulesTaken, TOOL_CATALOG } from '../tool-catalog.js';
import { ACP_KINDS, AGENT_RULE_KEYS, AGENT_TOOL_NAMES, RULE_ALIASES, SANDBOX_TOOL_NAMES, TOOL_PATH_ARGS } from '../tool-names.js';

/*
 * packages/agent-registry/tools.json: what the runner (apps/runner/src/rules.rs, acp.rs) and the
 * Mac app (apps/desktop/src-tauri/src/mac_runs/rules.rs, run.rs) read as they build, so they find
 * a call's rule as this API does. This test writes it from the catalog and tool-names.ts: after a
 * change to either, `pnpm --filter @otterflo/api exec vitest run src/tool-rules --update` writes it
 * again, and the runner's and the Mac app's tests read the new one.
 */
const FILE = '../../../../../../packages/agent-registry/tools.json';

const ABOUT =
  'Written from the product API (apps/api/src/tool-rules/lib/tool-catalog.ts and tool-names.ts) by its test, tools-file.spec.ts: change those, never this file, then `pnpm --filter @otterflo/api exec vitest run src/tool-rules --update` writes it again. ' +
  'The runner and the Mac app read it as they build, so their fallbacks are the API\'s: `tools` holds every catalog tool a run can be offered, by its rule key, with its source, ' +
  'whether it only reads, the rule it follows with no rule of its own and no `*` (`default`, and `mac` on a person\'s Mac for the sandbox\'s tools, as the API writes them for a run), ' +
  'the key whose rule it takes when it has none of its own (`follows`) and the rules it takes when not all three (`takes`). The API writes every sandbox tool\'s rule into a run\'s context, so these only decide for a tool it left out. ' +
  '`sandbox`: the names agents give their own tools and the ACP kinds, and the sandbox tool each is; other names for rule keys, looked up in order; rule keys of agents\' own tools the catalog lists no default for; ' +
  'and the arguments that name files. `limits`: the largest MCP call and the largest file in or out through the file tools, in bytes. ' +
  '`mediaTypes`: a saved file\'s media type by its extension, the text ones first.';

interface ToolEntry {
  source: 'otterflo' | 'sandbox';
  readOnly: boolean;
  default: ToolRuleValue;
  mac?: ToolRuleValue;
  follows?: string;
  takes?: ToolRuleValue[];
}

/** tools.json, from the catalog: what a run gets for a tool when nothing is stored, in Auto, on a sandbox and on a Mac. */
function toolsFile() {
  const written = runRules('auto', {}, 'sandbox');
  const onMac = macRules({ sandbox: { kind: 'mac' } }, runRules('auto', {}, 'mac')).rules;
  const tools: Record<string, ToolEntry> = {};
  for (const tool of [...TOOL_CATALOG].filter((one) => offeredToRuns(one.tool)).sort((a, b) => a.tool.localeCompare(b.tool))) {
    const takes = rulesTaken(tool.tool);
    tools[tool.tool] = {
      source: tool.source,
      readOnly: tool.readOnly,
      default: written[tool.tool] ?? defaultRule(tool.tool, tool.readOnly, 'sandbox'),
      ...(tool.source === 'sandbox' ? { mac: onMac[tool.tool] ?? defaultRule(tool.tool, tool.readOnly, 'mac') } : {}),
      ...(tool.follows ? { follows: tool.follows } : {}),
      ...(takes.length < 3 ? { takes } : {}),
    };
  }
  return {
    about: ABOUT,
    tools,
    sandbox: {
      toolNames: AGENT_TOOL_NAMES,
      kinds: ACP_KINDS,
      ruleAliases: Object.entries(RULE_ALIASES),
      agentRuleKeys: AGENT_RULE_KEYS,
      pathArgs: TOOL_PATH_ARGS,
    },
    limits: { mcpCallBytes: MCP_BODY_LIMIT, fileBytes: MAX_BASE64_BYTES },
    mediaTypes: { text: TEXT_MEDIA_TYPES, binary: BINARY_MEDIA_TYPES },
  };
}

/** A value on one line: `{ "source": "sandbox", "readOnly": true }`. */
const inline = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (value && typeof value === 'object') return `{ ${Object.entries(value).map(([key, inner]) => `${JSON.stringify(key)}: ${inline(inner)}`).join(', ')} }`;
  return JSON.stringify(value);
};

/** An object with one entry per line, each value on one line. */
const lines = (value: object, indent: string): string => `{\n${Object.entries(value).map(([key, inner]) => `${indent}  ${JSON.stringify(key)}: ${inline(inner)}`).join(',\n')}\n${indent}}`;

function format(file: ReturnType<typeof toolsFile>): string {
  const sandbox = Object.entries(file.sandbox)
    .map(([key, value]) => `    ${JSON.stringify(key)}: ${Array.isArray(value) ? inline(value) : lines(value, '    ')}`)
    .join(',\n');
  const mediaTypes = Object.entries(file.mediaTypes)
    .map(([key, value]) => `    ${JSON.stringify(key)}: ${lines(value, '    ')}`)
    .join(',\n');
  return `{\n  "about": ${JSON.stringify(file.about)},\n  "tools": ${lines(file.tools, '  ')},\n  "sandbox": {\n${sandbox}\n  },\n  "limits": ${inline(file.limits)},\n  "mediaTypes": {\n${mediaTypes}\n  }\n}\n`;
}

describe('packages/agent-registry/tools.json', () => {
  it('is written from the catalog and the tool names (`vitest run src/tool-rules --update` writes it again)', async () => {
    await expect(format(toolsFile())).toMatchFileSnapshot(FILE);
  });

  it('gives every tool the default the API gives it, and the sandbox tools theirs on a Mac', () => {
    const { tools } = toolsFile();
    // The sandbox's own tools as a run gets them when nothing is stored (contracts/agent-runs.md, "Rule keys").
    expect(Object.fromEntries(Object.entries(tools).filter(([, tool]) => tool.source === 'sandbox').map(([key, tool]) => [key, [tool.default, tool.mac]]))).toEqual({
      edit: ['allowed', 'ask'],
      git_force_push: ['ask', 'ask'],
      git_push: ['allowed', 'allowed'],
      glob: ['allowed', 'allowed'],
      grep: ['allowed', 'allowed'],
      read: ['allowed', 'allowed'],
      shell: ['allowed', 'ask'],
      skill: ['allowed', 'allowed'],
      use_secret: ['ask', 'ask'],
      webfetch: ['off', 'off'],
    });
    expect(tools.write_file).toEqual({ source: 'otterflo', readOnly: false, default: 'allowed' });
    expect(tools.read_file).toEqual({ source: 'otterflo', readOnly: true, default: 'allowed' });
    expect(tools.restore_version?.default).toBe('allowed');
    expect(tools.open_pull_request?.default).toBe('ask');
    expect(tools.merge_pull_request).toEqual({ source: 'otterflo', readOnly: false, default: 'ask', takes: ['ask', 'off'] });
    expect(tools.webfetch?.takes).toEqual(['allowed', 'off']);
    expect(tools.glob?.follows).toBe('read');
    // People's buttons and chat lists are never a run's.
    expect(tools.fix_file).toBeUndefined();
    expect(tools.delete_chat).toBeUndefined();
    expect(Object.values(tools).filter((tool) => tool.source === 'otterflo' && tool.readOnly).length).toBeGreaterThan(30);
  });

  it("names only sandbox tools, and rule keys the runner and the Mac app can follow", () => {
    const sandboxKeys = new Set(TOOL_CATALOG.filter((tool) => tool.source === 'sandbox').map((tool) => tool.tool));
    const toolKey = (tool: string) => RULE_ALIASES[tool] ?? tool;
    for (const tool of [...Object.values(AGENT_TOOL_NAMES), ...Object.values(ACP_KINDS)]) expect(SANDBOX_TOOL_NAMES).toContain(tool);
    // Each sandbox tool's rule key is the catalog's, or one of the agents' own keys the catalog lists no default for.
    for (const tool of SANDBOX_TOOL_NAMES) expect(sandboxKeys.has(toolKey(tool)) || AGENT_RULE_KEYS.includes(toolKey(tool)), tool).toBe(true);
    for (const target of Object.values(RULE_ALIASES)) expect(sandboxKeys.has(target), target).toBe(true);
    for (const key of AGENT_RULE_KEYS) expect(sandboxKeys.has(key) || TOOL_CATALOG.some((tool) => tool.tool === key), key).toBe(false);
    // Every tool's own name is its name: agents' names are compared in lower case.
    for (const name of Object.keys(AGENT_TOOL_NAMES)) expect(name).toBe(name.toLowerCase());
    for (const tool of SANDBOX_TOOL_NAMES) expect(AGENT_TOOL_NAMES[tool]).toBe(tool);
  });

  it("places a sandbox file tool's step by every argument the runner and the Mac app read paths from", () => {
    expect(SANDBOX_PATH_ARGS).toEqual(['locations', ...TOOL_PATH_ARGS]);
    // The names the runner and the Mac app give the sandbox's file tools in their steps.
    for (const tool of ['read', 'edit', 'write', 'patch', 'glob', 'grep']) expect(SANDBOX_FILE_TOOLS.has(tool), tool).toBe(true);
    for (const tool of ['shell', 'webfetch', 'websearch', 'skill']) expect(SANDBOX_FILE_TOOLS.has(tool), tool).toBe(false);
  });
});
