// What coding agents call their own tools, and which sandbox tool each one is (contracts/agent-runs.md,
// "Rule keys"): how the runner (apps/runner/src/acp.rs) and the Mac app
// (apps/desktop/src-tauri/src/mac_runs/rules.rs) find the rule for an agent's call, and which of
// its arguments name files. They read these from packages/agent-registry/tools.json, which
// __tests__/tools-file.spec.ts writes from this file and the tool catalog. Framework-free.

/**
 * A coding agent's own tool, as the runner and the Mac app name it in step events (server
 * `sandbox`). Its rule key is its name, but `write` and `patch` follow `edit`'s rule.
 */
export const SANDBOX_TOOL_NAMES = ['shell', 'edit', 'write', 'patch', 'read', 'glob', 'grep', 'webfetch', 'websearch', 'skill'] as const;
export type SandboxToolName = (typeof SANDBOX_TOOL_NAMES)[number];

/** Built-in tool names across agents (Claude Code's, Codex's, OpenCode's, Antigravity's), compared in lower case, and the sandbox tool each one is. */
export const AGENT_TOOL_NAMES: Readonly<Record<string, SandboxToolName>> = {
  shell: 'shell',
  bash: 'shell',
  exec: 'shell',
  exec_command: 'shell',
  shell_command: 'shell',
  local_shell: 'shell',
  run_command: 'shell',
  terminal: 'shell',
  edit: 'edit',
  multiedit: 'edit',
  str_replace: 'edit',
  notebookedit: 'edit',
  delete: 'edit',
  move: 'edit',
  write: 'write',
  create: 'write',
  patch: 'patch',
  apply_patch: 'patch',
  read: 'read',
  view: 'read',
  glob: 'glob',
  ls: 'glob',
  list: 'glob',
  grep: 'grep',
  search: 'grep',
  webfetch: 'webfetch',
  web_fetch: 'webfetch',
  fetch: 'webfetch',
  websearch: 'websearch',
  web_search: 'websearch',
  skill: 'skill',
};

/** ACP tool call kinds, for a call whose name says nothing known, and the sandbox tool each one is. */
export const ACP_KINDS: Readonly<Record<string, SandboxToolName>> = {
  execute: 'shell',
  edit: 'edit',
  delete: 'edit',
  move: 'edit',
  read: 'read',
  search: 'grep',
  fetch: 'webfetch',
};

/** Other names a stored rule may give a sandbox tool's rule key: `bash` for `shell`, `write` and `patch` for `edit`. */
export const RULE_ALIASES: Readonly<Record<string, string>> = { bash: 'shell', write: 'edit', patch: 'edit' };

/**
 * Rule keys of agents' own sandbox tools that the catalog doesn't list: no settings page shows
 * them, but a card's Always allow saves a rule for one (OpenCode's and Claude Code's web search).
 * With no rule of their own they follow `*`, else they ask, as any tool the catalog doesn't know.
 */
export const AGENT_RULE_KEYS: readonly string[] = ['websearch', 'external_directory'];

/**
 * Arguments of agents' own tools that name a file or folder, ACP `locations` aside: the ones a
 * step's paths are read from (the runner's `step.started` input, the Mac app's `paths`) and chat
 * sharing places a step by (sharing/lib/step-places.ts).
 */
export const TOOL_PATH_ARGS: readonly string[] = [
  'path',
  'filePath',
  'file_path',
  'filepath',
  'notebook_path',
  'paths',
  'files',
  'filePaths',
  'file_paths',
  'dir',
  'directory',
  'cwd',
  'source',
  'from',
  'to',
  'destination',
  'dest',
  'target',
  'old_path',
  'oldPath',
  'new_path',
  'newPath',
];
