// "Your access" (contracts/agents-anywhere.md, "Your access"): near the top of a generated
// AGENTS.md, compact and plain, what its person (or a run, for its reach) can open, use and
// change. Names only: never columns, rows, account contents, folders they can't open, or a
// secret's value. Framework-free.
import { dollars } from '../../spend/lib/budget-math.js';
import { MODE_NAMES, type RunMode } from '../../runs/lib/run-types.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { BUTTON_TOOLS, ruleForTool, TOOL_CATALOG } from '../../tool-rules/lib/tool-catalog.js';
import { PLAN_ACCESS_NOTE } from '../../plans/lib/plan-words.js';
import { ASK_ACCESS_NOTE } from '../../runs/lib/permission-mode.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';

export const ACCESS_CHARS = 3_000;
export const MAX_FOLDERS = 12;
export const MAX_REPOS = 12;
export const MAX_DATABASES = 10;
export const MAX_PLUGINS = 10;
export const MAX_SECRETS = 20;

/** An account's rule for an ability; Needs approval runs in Auto and asks in the other modes (contracts/plugins.md, "Rules"). */
export type AbilityRule = 'allowed' | 'needs_approval' | 'ask' | 'off';

/** Who the files are for: the person, or one of their runs, which may reach less. */
export type AccessReach = { kind: 'person' } | { kind: 'task'; team: string; folder: string } | { kind: 'chat'; shared: boolean };

export interface AccessFacts {
  personName: string;
  role: WorkspaceRole;
  workspaceName: string;
  /** The person's teams, General left out, in order. */
  teams: string[];
  reach: AccessReach;
  /** Team folders, in order: General first. */
  folders: Array<{ path: string; canEdit: boolean }>;
  repos: Array<{ path: string; repo: string; branch: string }>;
  /** The workspace's GitHub link: pull requests open only while it is connected. */
  github: 'connected' | 'suspended' | 'none';
  databases: Array<{ name: string; folder: string; kind: string; audience: string | null; masked: boolean }>;
  plugins: Array<{ name: string; handle: string; providerName: string; whose: 'workspace' | 'yours'; abilities: Array<{ id: string; rule: AbilityRule }> }>;
  secrets: string[];
  budgets: {
    /** The most one run may spend: a run's own limit, or the person's role cap. */
    runCents: number;
    /** The monthly budgets that charge the person's runs, narrowest first. */
    monthly: Array<{ name: string; limitCents: number }>;
  };
  /** The rules as they apply: the person's (workspace and own), with the mode on top. */
  rules: Record<string, ToolRuleValue>;
  mode: RunMode;
  /** The workspace's highest mode. */
  cap: RunMode;
  /** A run in a sandbox: its agent's own tools (shell, edits, pushes, the web) have rules too. */
  sandbox: boolean;
  /**
   * The run plans first and its plan isn't approved yet (contracts/agent-runs.md, "Plan first"): `rules` are the
   * ones once it is, and a line says nothing changes until then. Absent: it doesn't plan first.
   */
  planFirst?: boolean;
  /** The run is in Ask (contracts/agent-runs.md, "Ask"): `rules` have every change asking, and a line says so. Absent: it isn't. */
  ask?: boolean;
}

export { MODE_NAMES };

/**
 * What each mode means for the agent, after its name (contracts/agent-runs.md, "Run modes"). In
 * Auto and Full access the rules ask where a person must decide, so the agent doesn't ask first.
 */
export const MODE_MEANING: Record<RunMode, string> = {
  ask_before_changes: 'every change asks first',
  accept_edits: 'file, task and code edits run; other changes ask first',
  auto: 'changes that can be undone run; deleting, sending, spending and access changes ask first. Go ahead with steps that can be undone without asking the person',
  full_access: 'everything that is not off runs, except what asks every time',
};

const RULE_NAMES: Record<AbilityRule, string> = { allowed: 'Allowed', needs_approval: 'Needs approval (runs in Auto, asks first in other modes)', ask: 'Asks first', off: 'Off' };

interface RulePhrase {
  label: string;
  tools: string[];
  plural?: boolean;
  /** Said instead of "runs" when every tool is Allowed. */
  allowed?: string;
  /** Only for runs in a sandbox. */
  sandbox?: boolean;
}

/** A group's tools that agents call: a button a person presses (fix_file) isn't one. */
const groupTools = (group: string) =>
  TOOL_CATALOG.filter((tool) => tool.group === group && tool.source === 'otterflo' && !BUTTON_TOOLS.has(tool.tool)).map((tool) => tool.tool);

/** The rule groups "Rules" names, in this order. */
export const RULE_PHRASES: readonly RulePhrase[] = [
  { label: 'reading', tools: groupTools('read') },
  { label: 'writing files', tools: groupTools('write') },
  { label: 'restoring versions', tools: groupTools('restore') },
  { label: 'changing tasks', tools: groupTools('tasks') },
  { label: 'queries', tools: ['query_source'], plural: true },
  { label: 'plugin calls', tools: ['run_plugin_api'], plural: true, allowed: "follow each account's rules" },
  { label: 'making routines', tools: ['create_routine', 'update_routine'] },
  { label: 'starting agents', tools: ['start_helpers'] },
  // A person's own instructions change at once, unless the tool is off (contracts/agents-anywhere.md, "Instructions").
  { label: 'changing team and workspace instructions', tools: ['update_instructions'] },
  { label: 'editing designs', tools: groupTools('design') },
  // The web tools, through the web service (contracts/web-tools.md): for every agent, sandbox or not.
  { label: 'searching and reading the web', tools: ['web_search', 'web_fetch'] },
  { label: 'shell commands', tools: ['shell'], plural: true, sandbox: true },
  { label: 'editing code', tools: ['edit'], sandbox: true },
  { label: 'pushing to GitHub', tools: ['git_push'], sandbox: true },
  { label: 'rewriting a pushed branch', tools: ['git_force_push'], sandbox: true },
  { label: 'internet access in the sandbox', tools: ['webfetch'], sandbox: true },
];

const READ_ONLY = new Set(TOOL_CATALOG.filter((tool) => tool.readOnly).map((tool) => tool.tool));

/** A tool's rule as it applies. Tools the catalog doesn't know yet (open_pull_request) change things. */
export const ruleOf = (tool: string, rules: Record<string, ToolRuleValue>): ToolRuleValue => ruleForTool(tool, rules, READ_ONLY.has(tool));

function said(rule: ToolRuleValue | 'mixed', plural: boolean): string {
  if (rule === 'allowed') return plural ? 'run' : 'runs';
  if (rule === 'ask') return plural ? 'ask first' : 'asks first';
  if (rule === 'off') return plural ? 'are off' : 'is off';
  return plural ? 'vary by tool' : 'varies by tool';
}

/** "reading runs, writing files asks first, queries ask first, …". */
export function rulesLine(rules: Record<string, ToolRuleValue>, sandbox: boolean): string {
  const parts: string[] = [];
  for (const phrase of RULE_PHRASES) {
    if (phrase.sandbox && !sandbox) continue;
    const found = new Set(phrase.tools.map((tool) => ruleOf(tool, rules)));
    const rule = found.size === 1 ? [...found][0]! : 'mixed';
    parts.push(rule === 'allowed' && phrase.allowed ? `${phrase.label} ${phrase.allowed}` : `${phrase.label} ${said(rule, !!phrase.plural)}`);
  }
  return parts.join(', ');
}

/** A rule word for a sentence: "asks first", "runs", "is off". */
const ruleWord = (rule: ToolRuleValue) => said(rule, false);

const list = (items: string[], max: number, more: (n: number) => string) =>
  items.length > max ? [...items.slice(0, max), more(items.length - max)].join(', ') : items.join(', ');

function whoLine(facts: AccessFacts): string {
  const teams = facts.teams.length ? `${facts.teams.length === 1 ? 'team' : 'teams'} ${facts.teams.join(', ')}` : 'in General only';
  const line = `${facts.personName} · ${facts.role} of ${facts.workspaceName} · ${teams}. Check live with workspace_map, describe_folder, list_sources and list_plugins.`;
  if (facts.reach.kind === 'task') {
    return `${line} This task's run reaches what everyone in ${facts.reach.team} can open, and changes files in ${facts.reach.folder} only.`;
  }
  if (facts.reach.kind === 'chat' && facts.reach.shared) return `${line} This chat is shared, so this run reaches only what everyone reading it can open.`;
  return line;
}

function pluginsLine(facts: AccessFacts): string | null {
  if (!facts.plugins.length) return null;
  if (ruleOf('run_plugin_api', facts.rules) === 'off') return '- Plugins: off (your rules turn run_plugin_api off)';
  const callsAsk = ruleOf('run_plugin_api', facts.rules) === 'ask';
  if (facts.plugins.length > MAX_PLUGINS) {
    const counts = new Map<string, number>();
    for (const plugin of facts.plugins) counts.set(plugin.providerName, (counts.get(plugin.providerName) ?? 0) + 1);
    const byProvider = [...counts].map(([name, n]) => `${name} ${n}`).join(', ');
    return `- Plugins: ${facts.plugins.length} accounts (${byProvider}); list_plugins shows each one's rules${callsAsk ? '. Every plugin call asks first' : ''}`;
  }
  const accounts = facts.plugins.map((plugin) => {
    const whose = plugin.whose === 'workspace' ? "the workspace's" : 'yours';
    // A call's rule is the stricter of the ability's and run_plugin_api's (contracts/plugins.md, "Rules").
    const abilities = plugin.abilities.map(({ id, rule }) => `${id} ${RULE_NAMES[callsAsk && (rule === 'allowed' || rule === 'needs_approval') ? 'ask' : rule]}`).join(', ');
    // Its name first: what run_plugin_api's plugin takes.
    return `${plugin.name} (${plugin.providerName} · ${plugin.handle}, ${whose}): ${abilities}`;
  });
  return `- Plugins: ${accounts.join(' · ')}`;
}

function reposLine(facts: AccessFacts): string | null {
  if (!facts.repos.length) return null;
  const repos = list(
    facts.repos.map((repo) => `${repo.path} · ${repo.repo} (${repo.branch})`),
    MAX_REPOS,
    (n) => `… and ${n} more (workspace_map)`,
  );
  // A run opens one from its own conversation's branch without asking when no rule is set
  // (contracts/github.md, "The push rule"); from any other branch it asks.
  const ownBranch = facts.sandbox && facts.rules.open_pull_request === undefined && facts.rules['*'] === undefined;
  const prs =
    facts.github === 'connected'
      ? `pull requests through open_pull_request (${ownBranch ? 'runs for your own branch, asks first for others' : ruleWord(ruleOf('open_pull_request', facts.rules))})`
      : `GitHub isn't connected to ${facts.workspaceName} right now, so pull requests can't open`;
  const push = facts.sandbox ? `Pushes go through Otterflo (git_push ${ruleWord(ruleOf('git_push', facts.rules))})` : 'Push with your own git';
  return `- Repos: ${repos}. ${push}; ${prs}`;
}

function databasesLine(facts: AccessFacts): string | null {
  if (!facts.databases.length) return null;
  const rows = facts.databases.map((db) => {
    const audience = db.audience ? `as ${db.audience}` : 'as the default audience';
    return `${db.name} in ${db.folder} (${db.kind}, ${audience}${db.masked ? '; some columns are masked' : ''})`;
  });
  return `- Databases: ${list(rows, MAX_DATABASES, (n) => `… and ${n} more (list_sources)`)}`;
}

function secretsLine(facts: AccessFacts): string | null {
  if (!facts.secrets.length) return null;
  const names = list(facts.secrets, MAX_SECRETS, (n) => `… and ${n} more`);
  return facts.reach.kind === 'person'
    ? `- Secrets Otterflo runs may use: ${names} (names only; never in this folder)`
    : `- Secrets this run may get: ${names} (environment variables; names only here)`;
}

function budgetsLine(facts: AccessFacts): string {
  const run = facts.reach.kind === 'person' ? `a run for you may spend up to ${dollars(facts.budgets.runCents)}` : `this run may spend up to ${dollars(facts.budgets.runCents)}`;
  const monthly = facts.budgets.monthly.length
    ? `monthly: ${facts.budgets.monthly.map((budget) => `${budget.name} ${dollars(budget.limitCents)}`).join(', ')}`
    : 'no monthly budgets';
  return `- Budgets: ${run}; ${monthly}`;
}

function rulesSentence(facts: AccessFacts): string {
  const capped = facts.mode === facts.cap ? '' : ` (${facts.workspaceName} allows up to ${MODE_NAMES[facts.cap]})`;
  return `- Rules: ${rulesLine(facts.rules, facts.sandbox)}. Mode: ${MODE_NAMES[facts.mode]}${capped}: ${MODE_MEANING[facts.mode]}`;
}

/** Shortens the longest lines, at a separator, until the section fits its budget. */
export function fitLines(head: string, lines: string[], budget = ACCESS_CHARS): string[] {
  const out = [...lines];
  const size = () => head.length + 2 + out.reduce((sum, line) => sum + line.length + 1, 0);
  for (let guard = 0; size() > budget && guard < 50; guard++) {
    const longest = out.reduce((best, line, i) => (line.length > out[best]!.length ? i : best), 0);
    const line = out[longest]!;
    const target = Math.max(80, line.length - (size() - budget) - 2);
    if (target >= line.length) break;
    const cut = Math.max(line.lastIndexOf(' · ', target), line.lastIndexOf(', ', target));
    out[longest] = `${line.slice(0, cut > 40 ? cut : target).trimEnd()} …`;
  }
  return out;
}

/** The section's body, under its "## Your access" heading. */
export function renderYourAccess(facts: AccessFacts): string {
  const head = whoLine(facts);
  const folders = facts.folders.length
    ? list(
        facts.folders.map((folder) => `${folder.path} (${folder.canEdit ? 'can edit' : 'read only'})`),
        MAX_FOLDERS,
        (n) => `… and ${n} more (workspace_map)`,
      )
    : 'none you can open';
  const lines = [
    `- Folders: ${folders}`,
    reposLine(facts),
    databasesLine(facts),
    pluginsLine(facts),
    secretsLine(facts),
    budgetsLine(facts),
    facts.planFirst ? PLAN_ACCESS_NOTE : null,
    facts.ask ? ASK_ACCESS_NOTE : null,
    rulesSentence(facts),
  ].filter((line): line is string => !!line);
  return [head, '', ...fitLines(head, lines)].join('\n');
}
