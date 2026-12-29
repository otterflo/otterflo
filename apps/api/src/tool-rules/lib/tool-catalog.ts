// The tools an agent run can use, for the tool rules settings page, and how a rule is found for
// one. Framework-free. One set of rules covers both kinds of tool:
// - The Otterflo MCP tools (files, tasks), enforced by the API's MCP server for run tokens.
// - The sandbox's own tools, used by coding agents inside their sandbox and enforced by the
//   runner (apps/runner/src/rules.rs, "Rule keys").
import { LOOKUPS, lookupCategoryById } from '@otterflo/lookups';
import type { ToolRuleValue } from '../entities/tool-rule.entity.js';

/**
 * The groups of the agent rules settings page, in the order it shows them. A group with no tools
 * (Move, rename and delete, until a tool does that) is left out.
 */
export const TOOL_GROUPS = [
  { id: 'read', title: 'Read files and tasks' },
  { id: 'write', title: 'Write files' },
  { id: 'design', title: 'Edit designs' },
  // generate_image (contracts/model-routing.md, "Images"): makes a file and spends money, so it is a switch of its own.
  { id: 'images', title: 'Generate images' },
  { id: 'move', title: 'Move, rename and delete' },
  { id: 'restore', title: 'Restore old versions' },
  { id: 'tasks', title: 'Create and update tasks' },
  { id: 'data', title: 'Query data sources' },
  { id: 'plugins', title: 'Use plugins' },
  { id: 'routines', title: 'Routines' },
  { id: 'chats', title: 'Chats' },
  { id: 'instructions', title: 'Change agent instructions' },
  // contracts/memory.md, "MCP tools".
  { id: 'memory', title: 'Remember and recall' },
  // contracts/skills.md, "MCP tools for changes": using a skill is the `skill` rule, in the read group.
  { id: 'skills', title: 'Make and improve skills' },
  { id: 'shell', title: 'Run shell commands' },
  { id: 'code', title: 'Edit code' },
  // Pushes from runs, and pull requests from any agent (contracts/agents-anywhere.md, "GitHub tools").
  { id: 'git', title: 'GitHub' },
  { id: 'secrets', title: 'Use secrets' },
  // The web tools on the MCP server (contracts/web-tools.md), and the sandbox's own internet access.
  { id: 'web', title: 'Search and read the web' },
  // The built-in lookups (contracts/lookups.md, "Rules"): each lookup a tool of its own, read-only.
  { id: 'lookups', title: 'Use built-in lookups' },
  { id: 'post', title: 'Post to people' },
  // Runs that start runs (contracts/agent-swarms.md, "The MCP tools"): screens say "subagents", never "helpers".
  { id: 'helpers', title: 'Start and manage subagents' },
] as const;

export type ToolGroupId = (typeof TOOL_GROUPS)[number]['id'];
export interface ToolGroup {
  id: ToolGroupId;
  title: string;
}

export interface ToolInfo {
  /** The rule key, as in `PUT /v1/workspaces/:id/tool-rules`. */
  tool: string;
  title: string;
  /** `otterflo`: the Otterflo MCP server. `sandbox`: a coding agent's own tool, in its sandbox. */
  source: 'otterflo' | 'sandbox';
  /** Tools that only read (MCP `readOnlyHint`). They run by default; so do the tools in ALLOW_BY_DEFAULT. */
  readOnly: boolean;
  /** Set when the tool has no rule of its own and follows another tool's rule instead. */
  follows?: string;
  /** Its group on the settings page (TOOL_GROUPS). */
  group: ToolGroupId;
  /** A built-in lookup's category title, for the settings page's subheads ("Search & SEO"). */
  category?: string;
}

/**
 * The Otterflo MCP server's tools (src/mcp/lib/mcp-server.ts). `readOnly` is their `readOnlyHint`;
 * a unit test keeps this list in step with the server.
 */
export const OTTERFLO_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_files', title: 'List files', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'read_file', title: 'Read a file', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'write_file', title: 'Write a file', source: 'otterflo', readOnly: false, group: 'write' },
  { tool: 'search_files', title: 'Search files', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'list_versions', title: 'List versions', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'restore_version', title: 'Restore a version', source: 'otterflo', readOnly: false, group: 'restore' },
  // contracts/search.md. `grep_files`, not `grep`: that key is the sandbox's own grep, which follows `read`.
  { tool: 'search', title: 'Search', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'grep_files', title: 'Grep files', source: 'otterflo', readOnly: true, group: 'read' },
  // contracts/workspace-map.md.
  { tool: 'workspace_map', title: 'Workspace map', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'describe_folder', title: 'Describe a folder', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'list_tasks', title: 'List tasks', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'get_task', title: 'Get a task', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'create_task', title: 'Create a task', source: 'otterflo', readOnly: false, group: 'tasks' },
  { tool: 'update_task', title: 'Update a task', source: 'otterflo', readOnly: false, group: 'tasks' },
  { tool: 'next_task', title: 'Next task', source: 'otterflo', readOnly: true, group: 'read' },
];

/**
 * A coding agent's own tools in its sandbox, by the rule keys the harness reads. `edit` covers
 * writing and patching files; `glob`, `grep` and `skill` follow `read` unless they have a rule.
 */
export const SANDBOX_TOOLS: readonly ToolInfo[] = [
  { tool: 'shell', title: 'Run commands', source: 'sandbox', readOnly: false, group: 'shell' },
  { tool: 'edit', title: 'Edit files', source: 'sandbox', readOnly: false, group: 'code' },
  { tool: 'read', title: 'Read files', source: 'sandbox', readOnly: true, group: 'read' },
  { tool: 'glob', title: 'Find files', source: 'sandbox', readOnly: true, follows: 'read', group: 'read' },
  { tool: 'grep', title: 'Search in files', source: 'sandbox', readOnly: true, follows: 'read', group: 'read' },
  { tool: 'skill', title: 'Use skills', source: 'sandbox', readOnly: true, follows: 'read', group: 'read' },
  // The sandbox's own internet (contracts/agent-runs.md, "Rule keys"): Allowed or Off. Off turns the web tools Off too (webToolRules).
  { tool: 'webfetch', title: 'Sandbox internet access', source: 'sandbox', readOnly: false, group: 'web' },
  // A push of a conversation's own branch, through the runner's git proxy or a Mac's own git
  // (contracts/agent-runs.md, "Git proxy"): Allowed by default (ALLOW_BY_DEFAULT).
  { tool: 'git_push', title: 'Push to GitHub', source: 'sandbox', readOnly: false, group: 'git' },
  // A push that rewrites the conversation's branch (not a fast-forward): the commits it drops leave
  // the branch on GitHub, so it asks by default. Such a push follows the stricter of this and git_push.
  { tool: 'git_force_push', title: 'Rewrite a pushed branch', source: 'sandbox', readOnly: false, group: 'git' },
];

/**
 * The data source tools (src/sources/lib/source-tools.ts, contracts/data-sources.md), served by
 * the same MCP server. All three only read, and run by default: masking and audiences apply.
 */
export const SOURCE_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_sources', title: 'List data sources', source: 'otterflo', readOnly: true, group: 'data' },
  { tool: 'describe_source', title: 'Describe a data source', source: 'otterflo', readOnly: true, group: 'data' },
  { tool: 'query_source', title: 'Query a data source', source: 'otterflo', readOnly: true, group: 'data' },
];

/**
 * The routines tools (src/routines/lib/routine-tools.ts, contracts/routines.md), served
 * by the same MCP server. Listing only reads; making, changing and pausing a routine run by
 * default (ALLOW_BY_DEFAULT): a routine runs at most in its maker's mode, and spend guards hold.
 */
export const ROUTINE_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_routines', title: 'List routines', source: 'otterflo', readOnly: true, group: 'routines' },
  { tool: 'create_routine', title: 'Create a routine', source: 'otterflo', readOnly: false, group: 'routines' },
  { tool: 'update_routine', title: 'Update a routine', source: 'otterflo', readOnly: false, group: 'routines' },
];

/**
 * The instruction tools (src/instructions/lib/instruction-tools.ts, contracts/agents-anywhere.md,
 * "Instructions"), served by the same MCP server. Reading runs; changing runs by default
 * (ALLOW_BY_DEFAULT), each layer keeping its versions, so a run says "Changed the Guide · Undo".
 * A member's change to the workspace's own is a request an owner or admin approves, whatever the
 * rule, and a person's own instructions change at once whatever the rule (unless it is Off).
 */
export const INSTRUCTION_TOOLS: readonly ToolInfo[] = [
  { tool: 'get_instructions', title: 'Get instructions', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'update_instructions', title: 'Change instructions', source: 'otterflo', readOnly: false, group: 'instructions' },
];

/**
 * The memory tools (src/memory/lib/memory-tools.ts, contracts/memory.md, "MCP tools"), for every
 * caller. recall only reads; remember saves at once with Undo, so it runs by default too
 * (AUTO_BY_DEFAULT: Ask before changes makes it ask, as every change). There is no forget tool:
 * people forget.
 */
export const MEMORY_TOOLS: readonly ToolInfo[] = [
  { tool: 'remember', title: 'Remember', source: 'otterflo', readOnly: false, group: 'memory' },
  { tool: 'recall', title: 'Recall', source: 'otterflo', readOnly: true, group: 'memory' },
];

/**
 * The skill tools that change skills (src/skills/lib/skill-tools.ts, contracts/skills.md, "MCP
 * tools for changes"). save_skill runs by default (AUTO_BY_DEFAULT): each change is a version with
 * Undo, and a run that read the outside world asks before it changes a shared skill whatever the
 * rule. delete_skill asks by default: it is the destructive one. Using skills is the `skill` rule
 * (list_skills and use_skill follow it, RULE_KEYS).
 */
export const SKILL_TOOLS: readonly ToolInfo[] = [
  { tool: 'save_skill', title: 'Make and improve skills', source: 'otterflo', readOnly: false, group: 'skills' },
  { tool: 'delete_skill', title: 'Delete skills', source: 'otterflo', readOnly: false, group: 'skills' },
];

/**
 * post_message (src/chats/lib/post-tools.ts, contracts/agent-runs.md, "Posts and the session"), for
 * runs with posts. It writes, but only where the run already works, so it runs by default
 * (ALLOW_BY_DEFAULT).
 */
export const POST_TOOLS: readonly ToolInfo[] = [{ tool: 'post_message', title: 'Post a message', source: 'otterflo', readOnly: false, group: 'post' }];

/**
 * The comment tools (src/comments/lib/comment-tools.ts, contracts/design.md, "Comments"), served by
 * the same MCP server. Listing reads; the others are in the design group, and run by default
 * (ALLOW_BY_DEFAULT), as the contract says of the design group.
 */
export const COMMENT_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_comments', title: 'List comments', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'add_comment', title: 'Add a comment', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'reply_comment', title: 'Reply to a comment', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'resolve_comment', title: 'Resolve a comment', source: 'otterflo', readOnly: false, group: 'design' },
];

/**
 * The design tools (src/design/lib/design-tools.ts, contracts/design.md, "Agents: the design tools"),
 * served by the same MCP server. The ones that only read join the read group; the others are in the
 * design group, and run by default (ALLOW_BY_DEFAULT).
 */
export const DESIGN_TOOLS: readonly ToolInfo[] = [
  { tool: 'design_get_info', title: 'Get a design', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'design_get_layers', title: 'Get layers', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'design_get_html', title: 'Get HTML', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'design_check', title: 'Check a design', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'design_create', title: 'Create a design', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_create_artboard', title: 'Create an artboard', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_write_html', title: 'Write HTML', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_update_styles', title: 'Update styles', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_set_text', title: 'Set text', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_rename_nodes', title: 'Rename layers', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_move_nodes', title: 'Move layers', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_duplicate_nodes', title: 'Duplicate layers', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_delete_nodes', title: 'Delete layers', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_add_asset', title: 'Add an asset', source: 'otterflo', readOnly: false, group: 'design' },
  // design_screenshot (src/design-export/lib/screenshot-tool.ts) and the live data tools (src/design-data/lib/design-data-tools.ts).
  { tool: 'design_screenshot', title: 'Screenshot a design', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'design_bind_data', title: 'Bind live data', source: 'otterflo', readOnly: false, group: 'design' },
  { tool: 'design_unbind', title: 'Unbind live data', source: 'otterflo', readOnly: false, group: 'design' },
];

/**
 * generate_image (src/images/lib/image-tools.ts, contracts/model-routing.md, "Images"), listed
 * while the workspace can use an image model. It runs by default (AUTO_BY_DEFAULT): each image is
 * a new version, and the spend guards hold its cost.
 */
export const IMAGE_TOOLS: readonly ToolInfo[] = [{ tool: 'generate_image', title: 'Generate an image', source: 'otterflo', readOnly: false, group: 'images' }];

/**
 * The document tools (src/documents/lib/document-tools.ts, contracts/documents.md), served by the
 * same MCP server. read_document only reads; convert_document saves a file, so it is in the write
 * group and runs by default, like write_file.
 */
export const DOCUMENT_TOOLS: readonly ToolInfo[] = [
  { tool: 'read_document', title: 'Read a document', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'convert_document', title: 'Convert a document', source: 'otterflo', readOnly: false, group: 'write' },
];

/**
 * use_secret (contracts/secrets.md, "Chats"): a chat run getting one of the workspace's secrets.
 * The runner asks with a card before the run starts; Ask or Off only (ASK_ONLY_TOOLS).
 */
export const SECRET_TOOLS: readonly ToolInfo[] = [{ tool: 'use_secret', title: 'Use a secret in a chat', source: 'sandbox', readOnly: false, group: 'secrets' }];

/**
 * The plugin tools (src/plugins/lib/plugin-tools.ts, contracts/plugins.md, "Agent tools"). Four only
 * read; run_plugin_api runs by default (ALLOW_BY_DEFAULT): each account's own rules decide, and a
 * write asks there. change_plugin_rules changes those rules when a person asks for it in their chat;
 * giving agents more asks each time (ASK_ONLY_TOOLS).
 */
export const PLUGIN_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_plugins', title: 'List plugins', source: 'otterflo', readOnly: true, group: 'plugins' },
  { tool: 'find_plugin_apis', title: 'Find plugin APIs', source: 'otterflo', readOnly: true, group: 'plugins' },
  { tool: 'describe_plugin_api', title: 'Describe a plugin API', source: 'otterflo', readOnly: true, group: 'plugins' },
  { tool: 'run_plugin_api', title: 'Run a plugin API', source: 'otterflo', readOnly: false, group: 'plugins' },
  { tool: 'get_plugin_result', title: 'Get a plugin result', source: 'otterflo', readOnly: true, group: 'plugins' },
  { tool: 'change_plugin_rules', title: 'Change what agents may do', source: 'otterflo', readOnly: false, group: 'plugins' },
];

/**
 * The GitHub tools (src/github/lib/mcp-tools.ts, contracts/agents-anywhere.md, "GitHub tools"), for
 * every caller: three reads, allowed by default; opening a pull request and commenting on one ask,
 * except for the caller's own conversation's branch and its pull request (OWN_BRANCH_TOOLS); watching one runs.
 */
export const GITHUB_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_pull_requests', title: 'List pull requests', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'get_pull_request', title: 'Get a pull request', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'get_checks', title: 'Get checks', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'open_pull_request', title: 'Open a pull request', source: 'otterflo', readOnly: false, group: 'git' },
  { tool: 'comment_on_pull_request', title: 'Comment on a pull request', source: 'otterflo', readOnly: false, group: 'git' },
  // contracts/github.md, "Watching a pull request": an agent turns watching of its own pull request on or off.
  { tool: 'watch_pull_request', title: 'Watch a pull request', source: 'otterflo', readOnly: false, group: 'git' },
  // contracts/pull-request-review.md, "Agent tools": threads are read; replying, resolving, editing and
  // updating the branch run on the conversation's own pull request and ask on any other (OWN_BRANCH_TOOLS).
  { tool: 'list_review_threads', title: 'List review threads', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'reply_to_review_comment', title: 'Reply to a review comment', source: 'otterflo', readOnly: false, group: 'git' },
  { tool: 'resolve_review_thread', title: 'Resolve a review thread', source: 'otterflo', readOnly: false, group: 'git' },
  { tool: 'update_pull_request', title: 'Update a pull request', source: 'otterflo', readOnly: false, group: 'git' },
  { tool: 'update_pull_request_branch', title: "Update a pull request's branch", source: 'otterflo', readOnly: false, group: 'git' },
];

/**
 * Fix with agent (contracts/agent-runs.md, "Fix with agent"): the button that asks the built-in agent
 * to repair a file that reads as broken. Not a tool a run calls: the button is the person's ask, so
 * it never makes a card. Allowed unless a workspace turns it Off, which hides the button
 * (BUTTON_TOOLS).
 */
export const FIX_TOOLS: readonly ToolInfo[] = [{ tool: 'fix_file', title: 'Fix a broken file with an agent', source: 'otterflo', readOnly: false, group: 'write' }];

/**
 * The chat tools (src/chats/lib/chat-tools.ts, contracts/product-api.md, "Pin, archive and delete"),
 * offered to API keys and sign-ins only, never to runs. Listing and reading only read; pinning and
 * archiving touch only the person's own lists (ALLOW_BY_DEFAULT); deleting asks every time
 * (ASK_ONLY_TOOLS).
 */
export const CHAT_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_chats', title: 'List chats', source: 'otterflo', readOnly: true, group: 'chats' },
  { tool: 'read_chat', title: 'Read a chat', source: 'otterflo', readOnly: true, group: 'chats' },
  { tool: 'update_chat', title: 'Pin or archive a chat', source: 'otterflo', readOnly: false, group: 'chats' },
  { tool: 'delete_chat', title: 'Delete a chat', source: 'otterflo', readOnly: false, group: 'chats' },
];

/**
 * The helper tools (src/swarms/lib/helper-tools.ts, contracts/agent-swarms.md, "The MCP tools"), for
 * runs that may lead and for local sessions. Starting runs by default (ALLOW_BY_DEFAULT): helpers
 * spend slices of the lead's own budget, and the spend guards stop them at their caps. Some starts
 * always ask (the gate's forced asks: a person's own plan, a private chat's context). Reading runs;
 * messaging and stopping the caller's own helpers run by default: a message to a helper that ended
 * starts a run, so it follows `start_helpers`.
 */
export const HELPER_TOOLS: readonly ToolInfo[] = [
  { tool: 'start_helpers', title: 'Start subagents', source: 'otterflo', readOnly: false, group: 'helpers' },
  { tool: 'list_helpers', title: 'List subagents', source: 'otterflo', readOnly: true, group: 'helpers' },
  { tool: 'get_helper', title: 'Get a subagent', source: 'otterflo', readOnly: true, group: 'helpers' },
  { tool: 'get_helper_result', title: "Get a subagent's result", source: 'otterflo', readOnly: true, group: 'helpers' },
  { tool: 'wait_for_helpers', title: 'Wait for subagents', source: 'otterflo', readOnly: true, group: 'helpers' },
  { tool: 'message_helper', title: 'Message a subagent', source: 'otterflo', readOnly: false, group: 'helpers' },
  { tool: 'stop_helper', title: 'Stop a subagent', source: 'otterflo', readOnly: false, group: 'helpers' },
];

/**
 * Decision cards (src/decision-cards/lib/decision-tools.ts, contracts/agent-swarms.md, "Asking the
 * person: decision cards"), for runs: asking the person and closing one's own card run by default
 * (ALLOW_BY_DEFAULT), the card being the ask. `merge_pull_request` is the rule for `ask_to_merge`
 * (RULE_KEYS): Ask or Off only (ASK_ONLY_TOOLS), since Otterflo never merges on its own; Off refuses
 * the tool, Ask makes its card.
 */
export const DECISION_TOOLS: readonly ToolInfo[] = [
  { tool: 'ask_person', title: 'Ask the person', source: 'otterflo', readOnly: false, group: 'post' },
  { tool: 'close_card', title: 'Close a card', source: 'otterflo', readOnly: false, group: 'post' },
  { tool: 'merge_pull_request', title: 'Merge a pull request', source: 'otterflo', readOnly: false, group: 'git' },
];

/**
 * web_search and web_fetch (src/web-tools/lib/web-tools.ts, contracts/web-tools.md), listed while
 * the server has a web service. Both only read, so they run by default; a stored `webfetch` rule
 * of Off turns them Off too (webToolRules).
 */
export const WEB_TOOLS: readonly ToolInfo[] = [
  { tool: 'web_search', title: 'Search the web', source: 'otterflo', readOnly: true, group: 'web' },
  { tool: 'web_fetch', title: 'Read a web page', source: 'otterflo', readOnly: true, group: 'web' },
];

/**
 * The built-in lookups (src/lookups/lib/lookup-tools.ts, contracts/lookups.md, "Rules"), from the
 * catalog (@otterflo/lookups): every lookup but web_search and web_fetch, which stay in the web
 * group. Each only reads, so with no rule it runs; rules take Allowed, Ask or Off. A stored
 * `webfetch` rule of Off doesn't touch them: they don't open the sandbox.
 */
export const LOOKUP_TOOLS: readonly ToolInfo[] = LOOKUPS.filter((entry) => !entry.webTool).map((entry) => ({
  tool: entry.id,
  title: entry.title,
  source: 'otterflo' as const,
  readOnly: true,
  group: 'lookups' as const,
  category: lookupCategoryById(entry.category)?.title ?? entry.category,
}));

/**
 * Tools whose rule has another key: `ask_to_merge` follows `merge_pull_request`, and list_skills
 * and use_skill follow `skill`, "Use skills" (contracts/skills.md, "The `skill` rule").
 */
export const RULE_KEYS: Readonly<Record<string, string>> = { ask_to_merge: 'merge_pull_request', list_skills: 'skill', use_skill: 'skill' };

/** The rule key a tool's call follows: its own name, or the key it follows (RULE_KEYS). */
export function ruleKeyOf(tool: string): string {
  return RULE_KEYS[tool] ?? tool;
}

export const TOOL_CATALOG: readonly ToolInfo[] = [
  ...OTTERFLO_TOOLS,
  ...FIX_TOOLS,
  ...SOURCE_TOOLS,
  ...PLUGIN_TOOLS,
  ...ROUTINE_TOOLS,
  ...CHAT_TOOLS,
  ...INSTRUCTION_TOOLS,
  ...MEMORY_TOOLS,
  ...SKILL_TOOLS,
  ...SANDBOX_TOOLS,
  ...POST_TOOLS,
  ...COMMENT_TOOLS,
  ...DESIGN_TOOLS,
  ...IMAGE_TOOLS,
  ...DOCUMENT_TOOLS,
  ...GITHUB_TOOLS,
  ...SECRET_TOOLS,
  ...HELPER_TOOLS,
  ...DECISION_TOOLS,
  ...WEB_TOOLS,
  ...LOOKUP_TOOLS,
];

/**
 * Tools that change something but became Auto on 2026-12-08 (contracts/agent-runs.md, "Run modes"):
 * each can be undone after the fact (a version, a restore, a revert) or is held by the spend
 * guards. They run when no rule is set; Ask before changes and Accept edits make them ask again
 * as they did before (`rulesForMode`), and the data migration of that day moved rules saved at
 * the old default (1796605000000-AutoByDefault). `comment_on_pull_request` runs on the
 * conversation's own pull request only (OWN_BRANCH_TOOLS).
 */
export const AUTO_BY_DEFAULT: readonly string[] = [
  // Every save is a new version, kept or rewound afterwards.
  'write_file',
  'convert_document',
  // A restore is a new version too: the replaced one stays, and the run says "Restored … · Undo".
  'restore_version',
  // A task is a versioned file: "Created DEV-14 · Undo", "Moved DEV-12 to Done · Undo".
  'create_task',
  'update_task',
  // The sandbox is disposable: files save back as versions, deletes are never applied.
  'shell',
  'edit',
  // Reads only; masking and audiences apply whatever the rule.
  'query_source',
  // Within the lead's own budget and the spend guards' caps.
  'start_helpers',
  // A new version each time, its cost held by the spend guards (contracts/model-routing.md, "Images").
  'generate_image',
  // A routine runs at most in its maker's mode, and can be paused or deleted.
  'create_routine',
  'update_routine',
  // Each layer keeps its versions: "Changed the Guide · Undo".
  'update_instructions',
  // Every save shows what happened, with Undo; only forgetting is destructive, and it is a person's (contracts/memory.md, "MCP tools").
  'remember',
  // Each change is a version of the skill's SKILL.md, with Undo on its line (contracts/skills.md).
  'save_skill',
  'comment_on_pull_request',
  // The review tools: on the conversation's own pull request only, as comment_on_pull_request (contracts/pull-request-review.md, "Agent tools").
  'reply_to_review_comment',
  'resolve_review_thread',
  'update_pull_request',
  'update_pull_request_branch',
];

/** The tools of AUTO_BY_DEFAULT that run with no rule on the conversation's own pull request only (OWN_BRANCH_TOOLS). */
const OWN_PULL_REQUEST_TOOLS: ReadonlySet<string> = new Set(['comment_on_pull_request', 'reply_to_review_comment', 'resolve_review_thread', 'update_pull_request', 'update_pull_request_branch']);

/**
 * Tools that change something but run when no rule is set: post_message writes only to the run's
 * own chat or task, what the design group's tools change can be undone from the design's history
 * (contracts/design.md), and the tools that became Auto (AUTO_BY_DEFAULT). A workspace or a
 * person can set them to Ask or Off.
 */
export const ALLOW_BY_DEFAULT: ReadonlySet<string> = new Set([
  ...AUTO_BY_DEFAULT.filter((tool) => !OWN_PULL_REQUEST_TOOLS.has(tool)),
  'post_message',
  // The button is the person's own ask (contracts/agent-runs.md, "Fix with agent").
  'fix_file',
  // Each account's own rules decide (contracts/plugins.md, "Rules").
  'run_plugin_api',
  // Every tool in the design group: the comment tools that write, and the design tools.
  ...TOOL_CATALOG.filter((tool) => tool.group === 'design').map((tool) => tool.tool),
  // A push goes to the conversation's own branch only; the person reviews it at the pull request
  // (contracts/github.md, "The push rule", decided 2026-12-03). Watching only wakes its own conversation.
  'git_push',
  'watch_pull_request',
  // Pins and archives are the person's own lists, which nobody else sees (contracts/product-api.md, "Pin, archive and delete").
  'update_chat',
  // A lead messages and stops only the helpers it started, and spends nothing (contracts/agent-swarms.md, "The MCP tools").
  'message_helper',
  'stop_helper',
  // A decision card is the ask itself; closing one is the run's own card (contracts/agent-swarms.md, "Asking the person").
  'ask_person',
  'close_card',
]);

/**
 * Tools that ask when no rule is set, except for the caller's own conversation's branch, where
 * they run: opening a pull request from a task run's task branch or a chat run's chat branch
 * (contracts/github.md, "The push rule"), and commenting on that branch's pull request. The MCP
 * server's gate decides per call (RunToolGate).
 */
export const OWN_BRANCH_TOOLS: ReadonlySet<string> = new Set(['open_pull_request', ...OWN_PULL_REQUEST_TOOLS]);

/**
 * Tools whose rule can only be Allowed or Off: a sandbox can't ask before each connection. With no
 * rule they are Off, and a rule that would make them ask (a `*` of Ask) makes them Off too.
 */
export const NO_ASK_TOOLS: ReadonlySet<string> = new Set(['webfetch']);

/**
 * Tools whose rule can only be Ask or Off: secrets in chats ask each time (contracts/secrets.md,
 * "Chats"), and so does deleting a chat for everyone (contracts/product-api.md, "Pin, archive and
 * delete"), and merging a pull request, whose card is the ask (contracts/agent-swarms.md, "Asking
 * the person": Otterflo never merges on its own), and letting agents do more with an app account
 * (contracts/plugins.md, "Asked for in a chat"): no agent opens its own rules. With no rule they ask;
 * neither a `*` of Allowed nor a run mode or a connection's Full access opens them, Off holds
 * (ruleForTool), and Always allow counts as Allow once. Runs' rules don't list use_secret: the API
 * applies the rule as it builds the context's `secrets`, and the runner asks for those; runs never
 * get delete_chat.
 */
export const ASK_ONLY_TOOLS: ReadonlySet<string> = new Set(['use_secret', 'delete_chat', 'merge_pull_request', 'change_plugin_rules']);

/**
 * Buttons a person presses, with a rule of their own: Allowed or Off only. Pressing the button is
 * the ask, so a rule that would make them ask (a `*` of Ask, or an old stored Ask) leaves them
 * Allowed; Off, the workspace's included, hides the button.
 */
export const BUTTON_TOOLS: ReadonlySet<string> = new Set(['fix_file']);

const ALL_RULES: readonly ToolRuleValue[] = ['allowed', 'ask', 'off'];

/** The rules a tool can be set to. */
export function rulesTaken(tool: string): ToolRuleValue[] {
  if (ASK_ONLY_TOOLS.has(tool)) return ['ask', 'off'];
  return NO_ASK_TOOLS.has(tool) || BUTTON_TOOLS.has(tool) ? ['allowed', 'off'] : [...ALL_RULES];
}

/**
 * Where a run's agent works, for the tools whose default depends on it: `sandbox` (Otterflo's
 * sandboxes, a server's or a person's cloud machine) or `mac` (a person's own Mac, with no sandbox
 * of Otterflo's, where commands run on the real machine as the person).
 */
export type RunPlace = 'sandbox' | 'mac';

/** Tools that ask by default on a person's Mac, though they run in a sandbox: nothing there undoes them. */
export const MAC_ASK_BY_DEFAULT: ReadonlySet<string> = new Set(['shell']);

/** The rule a tool follows with no rule of its own and no `*` rule. */
export function defaultRule(tool: string, readOnly: boolean, place: RunPlace = 'sandbox'): ToolRuleValue {
  if (NO_ASK_TOOLS.has(tool)) return 'off';
  if (ASK_ONLY_TOOLS.has(tool)) return 'ask';
  if (place === 'mac' && MAC_ASK_BY_DEFAULT.has(tool)) return 'ask';
  if (ALLOW_BY_DEFAULT.has(tool)) return 'allowed';
  return readOnly ? 'allowed' : 'ask';
}

/**
 * The tools for the settings page, by group in TOOL_GROUPS' order (the catalog's order within a
 * group), each with its group's id and title, its `default` (no rule set) and the rules it `takes`.
 * Groups without tools don't appear.
 */
export function toolsByGroup(
  catalog: readonly ToolInfo[] = TOOL_CATALOG,
): Array<Omit<ToolInfo, 'group'> & { group: ToolGroup; default: ToolRuleValue; takes: ToolRuleValue[] }> {
  return TOOL_GROUPS.flatMap((group) =>
    catalog
      .filter((tool) => tool.group === group.id)
      .map((tool) => ({
        ...tool,
        group: { id: group.id, title: group.title },
        default: defaultRule(tool.tool, tool.readOnly),
        takes: rulesTaken(tool.tool),
      })),
  );
}

/**
 * The rules a run gets, with the tools that take only Allowed or Off settled: one that would ask
 * (no rule and no `*`, a `*` of Ask, or an old stored Ask) is Off, written out, so the runner, the
 * runner and the harnesses never fall back to Ask for it. One that follows a `*` of Allowed or Off
 * (Full access, or the workspace's own) is left to follow it.
 */
export function settleNoAskTools(rules: Record<string, ToolRuleValue>): Record<string, ToolRuleValue> {
  const settled = { ...rules };
  for (const tool of NO_ASK_TOOLS) {
    const rule = settled[tool] ?? settled['*'];
    if (rule === undefined || rule === 'ask') settled[tool] = 'off';
  }
  return settled;
}

/**
 * The rule for a tool call: the tool's own rule, else the workspace's `*` rule, else the default
 * (defaultRule). Runs get every sandbox tool's rule written out (writeSandboxRules), so the runner
 * and a Mac never fall back on their own copies of these defaults.
 */
export function ruleForTool(tool: string, rules: Record<string, ToolRuleValue>, readOnly: boolean, place: RunPlace = 'sandbox'): ToolRuleValue {
  const rule = rules[tool] ?? rules['*'] ?? defaultRule(tool, readOnly, place);
  // webfetch never asks: Ask means Off for it. use_secret is never Allowed: Allowed means Ask for it.
  if (ASK_ONLY_TOOLS.has(tool) && rule === 'allowed') return 'ask';
  // A button is the person's ask already: Ask means Allowed for it.
  if (BUTTON_TOOLS.has(tool) && rule === 'ask') return 'allowed';
  return NO_ASK_TOOLS.has(tool) && rule === 'ask' ? 'off' : rule;
}

/**
 * The rules a run gets with every sandbox tool's rule written out (contracts/agent-runs.md, "Rule
 * keys"): `shell`, `edit`, `read`, `webfetch`, `git_push` and `git_force_push`, from their own
 * rule, the `*` rule or the default for the run's place. The tools that follow `read` (glob, grep,
 * skill) are left to follow it. So the runner and a Mac decide by what the API sent, never by
 * their own fallback, and an older runner can't keep asking where the API's default changed.
 */
export function writeSandboxRules(rules: Record<string, ToolRuleValue>, place: RunPlace = 'sandbox'): Record<string, ToolRuleValue> {
  const written = { ...rules };
  for (const tool of SANDBOX_TOOLS) {
    if (tool.follows) continue;
    written[tool.tool] = ruleForTool(tool.tool, rules, tool.readOnly, place);
  }
  return written;
}

/**
 * Plan first (contracts/agent-runs.md, "Plan first"): the tools that change something but stay on
 * while a run plans. `propose_plan` is how it ends planning; posting, asking and closing its own
 * card talk to its person; `run_plugin_api` keeps its reads (its writes are refused while the run
 * plans); `webfetch` is the sandbox's network, which reads the web under its own rule; `use_secret`
 * asks before the run starts. Tools that only read (`readOnlyHint`, the web tools among them) are
 * never kept from a planning run, so they need no place here.
 */
export const PLAN_KEEPS: ReadonlySet<string> = new Set(['propose_plan', 'post_message', 'ask_person', 'close_card', 'run_plugin_api', 'webfetch', 'use_secret']);

/** Tools no run is offered (people's buttons and chat lists): a planning run's rules leave them as they are. */
export function offeredToRuns(tool: string): boolean {
  return !BUTTON_TOOLS.has(tool) && !CHAT_TOOLS.some((chat) => chat.tool === tool);
}

/**
 * Whether a run that plans first is kept from a tool until its plan is approved: every tool that
 * changes something (not `readOnlyHint`), whatever MCP server or sandbox it is on, but the ones it
 * keeps (PLAN_KEEPS). The sandbox's `shell`, `edit`, `git_push` and `git_force_push` are among them.
 */
export function planLocks(tool: string, readOnly: boolean): boolean {
  return !readOnly && !PLAN_KEEPS.has(ruleKeyOf(tool));
}

/**
 * Tools whose own card is their person's ask (`ask_to_merge`: they merge from it), so the Ask
 * permission mode adds no card before it.
 */
const OWN_CARD_TOOLS: ReadonlySet<string> = new Set(['ask_to_merge']);

/**
 * Whether a tool asks in a run with the Ask permission mode (contracts/agent-runs.md, "Ask"): every
 * tool that changes something, as plan first holds back (planLocks: by `readOnlyHint`, on any MCP
 * server or the sandbox), so a tool added later asks until it says it only reads. The ones plan
 * first keeps (posting, asking and closing its own card, `propose_plan`, `run_plugin_api`'s reads,
 * `webfetch`, `use_secret`) keep their rules, and so does a tool whose own card is the ask.
 */
export function askLocks(tool: string, readOnly: boolean): boolean {
  return planLocks(tool, readOnly) && !OWN_CARD_TOOLS.has(tool);
}

const STRICTNESS: Record<ToolRuleValue, number> = { allowed: 0, ask: 1, off: 2 };

/** The stricter of two rules: Off over Ask over Allowed. */
export function stricterRule(a: ToolRuleValue, b: ToolRuleValue): ToolRuleValue {
  return STRICTNESS[a] >= STRICTNESS[b] ? a : b;
}

/**
 * The web tools under a person's stored rules (contracts/web-tools.md, "Rules"): a `webfetch` rule
 * of Off, the workspace's or the person's own, turns web_search and web_fetch Off too, whatever
 * their own rules say. `webfetch` with no rule (Off by default) leaves them as they are: they don't
 * open the sandbox. Called with the stored rules, before a mode or SANDBOX_EGRESS settles `webfetch`.
 */
export function webToolRules(stored: Record<string, ToolRuleValue>): Record<string, ToolRuleValue> {
  if (stored.webfetch !== 'off') return {};
  return Object.fromEntries(WEB_TOOLS.map((tool) => [tool.tool, 'off' as ToolRuleValue]));
}
