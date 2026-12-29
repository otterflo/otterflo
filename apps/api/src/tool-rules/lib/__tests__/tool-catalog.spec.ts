import { describe, expect, it } from 'vitest';
import { LOOKUPS } from '@otterflo/lookups';
import { planningRules, rulesForMode } from '../../../runs/lib/run-modes.js';
import { RUN_MODES } from '../../../runs/lib/run-types.js';
import { SCOPED_RUN_OFF } from '../../../runs/services/runs.service.js';
import {
  ALLOW_BY_DEFAULT,
  ASK_ONLY_TOOLS,
  AUTO_BY_DEFAULT,
  BUTTON_TOOLS,
  DECISION_TOOLS,
  defaultRule,
  GITHUB_TOOLS,
  HELPER_TOOLS,
  LOOKUP_TOOLS,
  NO_ASK_TOOLS,
  offeredToRuns,
  OWN_BRANCH_TOOLS,
  PLAN_KEEPS,
  planLocks,
  PLUGIN_TOOLS,
  ruleForTool,
  ruleKeyOf,
  rulesTaken,
  settleNoAskTools,
  SOURCE_TOOLS,
  stricterRule,
  TOOL_CATALOG,
  TOOL_GROUPS,
  type ToolInfo,
  toolsByGroup,
  webToolRules,
  writeSandboxRules,
} from '../tool-catalog.js';

describe('tool groups for the agent rules page', () => {
  it('lists every tool once, by group, in the page order, leaving out empty groups', () => {
    const tools = toolsByGroup();
    expect(tools.map((tool) => tool.tool).sort()).toEqual(TOOL_CATALOG.map((tool) => tool.tool).sort());
    const groups = [...new Set(tools.map((tool) => tool.group.id))];
    // Nothing moves, renames or deletes yet, so that group is left out.
    expect(groups).toEqual(['read', 'write', 'design', 'images', 'restore', 'tasks', 'data', 'plugins', 'routines', 'chats', 'instructions', 'memory', 'skills', 'shell', 'code', 'git', 'secrets', 'web', 'lookups', 'post', 'helpers']);
    expect(tools.map((tool) => [tool.tool, tool.group.title])).toEqual([
      ['list_files', 'Read files and tasks'],
      ['read_file', 'Read files and tasks'],
      ['search_files', 'Read files and tasks'],
      ['list_versions', 'Read files and tasks'],
      ['search', 'Read files and tasks'],
      ['grep_files', 'Read files and tasks'],
      ['workspace_map', 'Read files and tasks'],
      ['describe_folder', 'Read files and tasks'],
      ['list_tasks', 'Read files and tasks'],
      ['get_task', 'Read files and tasks'],
      ['next_task', 'Read files and tasks'],
      ['get_instructions', 'Read files and tasks'],
      ['read', 'Read files and tasks'],
      ['glob', 'Read files and tasks'],
      ['grep', 'Read files and tasks'],
      ['skill', 'Read files and tasks'],
      ['list_comments', 'Read files and tasks'],
      ['design_get_info', 'Read files and tasks'],
      ['design_get_layers', 'Read files and tasks'],
      ['design_get_html', 'Read files and tasks'],
      ['design_check', 'Read files and tasks'],
      ['design_screenshot', 'Read files and tasks'],
      ['read_document', 'Read files and tasks'],
      ['list_pull_requests', 'Read files and tasks'],
      ['get_pull_request', 'Read files and tasks'],
      ['get_checks', 'Read files and tasks'],
      ['list_review_threads', 'Read files and tasks'],
      ['write_file', 'Write files'],
      ['fix_file', 'Write files'],
      ['convert_document', 'Write files'],
      ['add_comment', 'Edit designs'],
      ['reply_comment', 'Edit designs'],
      ['resolve_comment', 'Edit designs'],
      ['design_create', 'Edit designs'],
      ['design_create_artboard', 'Edit designs'],
      ['design_write_html', 'Edit designs'],
      ['design_update_styles', 'Edit designs'],
      ['design_set_text', 'Edit designs'],
      ['design_rename_nodes', 'Edit designs'],
      ['design_move_nodes', 'Edit designs'],
      ['design_duplicate_nodes', 'Edit designs'],
      ['design_delete_nodes', 'Edit designs'],
      ['design_add_asset', 'Edit designs'],
      ['design_bind_data', 'Edit designs'],
      ['design_unbind', 'Edit designs'],
      ['generate_image', 'Generate images'],
      ['restore_version', 'Restore old versions'],
      ['create_task', 'Create and update tasks'],
      ['update_task', 'Create and update tasks'],
      ['list_sources', 'Query data sources'],
      ['describe_source', 'Query data sources'],
      ['query_source', 'Query data sources'],
      ['list_plugins', 'Use plugins'],
      ['find_plugin_apis', 'Use plugins'],
      ['describe_plugin_api', 'Use plugins'],
      ['run_plugin_api', 'Use plugins'],
      ['get_plugin_result', 'Use plugins'],
      ['change_plugin_rules', 'Use plugins'],
      ['list_routines', 'Routines'],
      ['create_routine', 'Routines'],
      ['update_routine', 'Routines'],
      ['list_chats', 'Chats'],
      ['read_chat', 'Chats'],
      ['update_chat', 'Chats'],
      ['delete_chat', 'Chats'],
      ['update_instructions', 'Change agent instructions'],
      ['remember', 'Remember and recall'],
      ['recall', 'Remember and recall'],
      ['save_skill', 'Make and improve skills'],
      ['delete_skill', 'Make and improve skills'],
      ['shell', 'Run shell commands'],
      ['edit', 'Edit code'],
      ['git_push', 'GitHub'],
      ['git_force_push', 'GitHub'],
      ['open_pull_request', 'GitHub'],
      ['comment_on_pull_request', 'GitHub'],
      ['watch_pull_request', 'GitHub'],
      ['reply_to_review_comment', 'GitHub'],
      ['resolve_review_thread', 'GitHub'],
      ['update_pull_request', 'GitHub'],
      ['update_pull_request_branch', 'GitHub'],
      ['merge_pull_request', 'GitHub'],
      ['use_secret', 'Use secrets'],
      ['webfetch', 'Search and read the web'],
      ['web_search', 'Search and read the web'],
      ['web_fetch', 'Search and read the web'],
      ...LOOKUP_TOOLS.map((tool) => [tool.tool, 'Use built-in lookups']),
      ['post_message', 'Post to people'],
      ['ask_person', 'Post to people'],
      ['close_card', 'Post to people'],
      ['start_helpers', 'Start and manage subagents'],
      ['list_helpers', 'Start and manage subagents'],
      ['get_helper', 'Start and manage subagents'],
      ['get_helper_result', 'Start and manage subagents'],
      ['wait_for_helpers', 'Start and manage subagents'],
      ['message_helper', 'Start and manage subagents'],
      ['stop_helper', 'Start and manage subagents'],
    ]);
  });

  it('keeps the groups in the order the page shows them, and shows one once it has a tool', () => {
    expect(TOOL_GROUPS.map((group) => group.title)).toEqual([
      'Read files and tasks',
      'Write files',
      'Edit designs',
      'Generate images',
      'Move, rename and delete',
      'Restore old versions',
      'Create and update tasks',
      'Query data sources',
      'Use plugins',
      'Routines',
      'Chats',
      'Change agent instructions',
      'Remember and recall',
      'Make and improve skills',
      'Run shell commands',
      'Edit code',
      'GitHub',
      'Use secrets',
      'Search and read the web',
      'Use built-in lookups',
      'Post to people',
      'Start and manage subagents',
    ]);
    const mover: ToolInfo = { tool: 'move_file', title: 'Move a file', source: 'otterflo', readOnly: false, group: 'move' };
    const tools = toolsByGroup([...TOOL_CATALOG, mover]);
    expect([...new Set(tools.map((tool) => tool.group.id))]).toEqual(['read', 'write', 'design', 'images', 'move', 'restore', 'tasks', 'data', 'plugins', 'routines', 'chats', 'instructions', 'memory', 'skills', 'shell', 'code', 'git', 'secrets', 'web', 'lookups', 'post', 'helpers']);
    expect(tools.find((tool) => tool.tool === 'move_file')?.group).toEqual({ id: 'move', title: 'Move, rename and delete' });
  });

  it('runs the web tools by default, and turns them Off with a stored webfetch rule of Off (contracts/web-tools.md, "Rules")', () => {
    const shown = Object.fromEntries(toolsByGroup().map((tool) => [tool.tool, [tool.default, tool.takes.join('/'), tool.title]]));
    expect(shown.web_search).toEqual(['allowed', 'allowed/ask/off', 'Search the web']);
    expect(shown.web_fetch).toEqual(['allowed', 'allowed/ask/off', 'Read a web page']);
    expect(shown.webfetch).toEqual(['off', 'allowed/off', 'Sandbox internet access']);
    // webfetch with no rule is Off by default: that only keeps the sandbox off the internet.
    expect(webToolRules({})).toEqual({});
    expect(webToolRules({ webfetch: 'allowed' })).toEqual({});
    expect(webToolRules({ webfetch: 'off', web_search: 'allowed' })).toEqual({ web_search: 'off', web_fetch: 'off' });
    expect(ruleForTool('web_search', {}, true)).toBe('allowed');
    expect(ruleForTool('web_fetch', { '*': 'off' }, true)).toBe('off');
    expect(ruleForTool('web_fetch', { web_fetch: 'ask' }, true)).toBe('ask');
    // Read-only: Ask before changes leaves them running.
    expect(ruleForTool('web_search', rulesForMode('ask_before_changes', {}), true)).toBe('allowed');
  });

  it('lists the built-in lookups in a group of their own, each Allowed with no rule, untouched by webfetch (contracts/lookups.md, "Rules")', () => {
    // Every lookup but the web tools, from the catalog, with its category for the page's subheads.
    expect(LOOKUP_TOOLS.map((tool) => tool.tool)).toEqual(LOOKUPS.filter((entry) => !entry.webTool).map((entry) => entry.id));
    expect(LOOKUP_TOOLS).toHaveLength(62);
    const shown = toolsByGroup().find((tool) => tool.tool === 'company_lookup');
    expect(shown).toMatchObject({ title: 'Look up a company', readOnly: true, category: 'Lead gen', group: { id: 'lookups', title: 'Use built-in lookups' }, default: 'allowed', takes: ['allowed', 'ask', 'off'] });
    expect(ruleForTool('news_search', {}, true)).toBe('allowed');
    expect(ruleForTool('news_search', { news_search: 'ask' }, true)).toBe('ask');
    // A stored webfetch rule of Off turns the web tools Off, never the lookups.
    expect(Object.keys(webToolRules({ webfetch: 'off' }))).toEqual(['web_search', 'web_fetch']);
    // Read-only: plan first and Ask before changes keep them.
    expect(planLocks('company_lookup', true)).toBe(false);
    expect(ruleForTool('company_lookup', rulesForMode('ask_before_changes', {}), true)).toBe('allowed');
    // A run kept to one folder spends nothing outside it.
    for (const tool of LOOKUP_TOOLS) expect(SCOPED_RUN_OFF[tool.tool]).toBe('off');
  });

  it('runs generate_image by default and can turn it Off; Ask before changes and Accept edits ask first (contracts/model-routing.md, "Images")', () => {
    const shown = toolsByGroup().find((tool) => tool.tool === 'generate_image');
    expect(shown).toMatchObject({ title: 'Generate an image', readOnly: false, group: { id: 'images', title: 'Generate images' }, default: 'allowed', takes: ['allowed', 'ask', 'off'] });
    expect(ruleForTool('generate_image', {}, false)).toBe('allowed');
    expect(ruleForTool('generate_image', { generate_image: 'off' }, false)).toBe('off');
    expect(ruleForTool('generate_image', rulesForMode('ask_before_changes', {}), false)).toBe('ask');
    // It spends money, so it isn't an edit Accept edits lets through.
    expect(ruleForTool('generate_image', rulesForMode('accept_edits', {}), false)).toBe('ask');
    expect(ruleForTool('generate_image', rulesForMode('full_access', {}), false)).toBe('allowed');
  });

  it('takes only Allowed or Off for webfetch, and it is Off when nothing is set', () => {
    expect([...NO_ASK_TOOLS]).toEqual(['webfetch']);
    expect(TOOL_CATALOG.find((tool) => tool.tool === 'webfetch')?.group).toBe('web');
    expect(rulesTaken('webfetch')).toEqual(['allowed', 'off']);
    expect(rulesTaken('shell')).toEqual(['allowed', 'ask', 'off']);
    // A sandbox's commands run; a person's Mac asks before them, with no sandbox of Otterflo's.
    expect([defaultRule('webfetch', false), defaultRule('shell', false), defaultRule('read', true)]).toEqual(['off', 'allowed', 'allowed']);
    expect([defaultRule('shell', false, 'mac'), defaultRule('edit', false, 'mac'), defaultRule('webfetch', false, 'mac')]).toEqual(['ask', 'allowed', 'off']);
    const shown = Object.fromEntries(toolsByGroup().map((tool) => [tool.tool, [tool.default, tool.takes.join('/')]]));
    expect(shown.webfetch).toEqual(['off', 'allowed/off']);
    expect(shown.write_file).toEqual(['allowed', 'allowed/ask/off']);
    expect(shown.list_files).toEqual(['allowed', 'allowed/ask/off']);
    // Data sources: every one only reads, and runs; masking and audiences hold whatever the rule.
    expect([shown.list_sources, shown.describe_source]).toEqual([['allowed', 'allowed/ask/off'], ['allowed', 'allowed/ask/off']]);
    expect(shown.query_source).toEqual(['allowed', 'allowed/ask/off']);
    expect(ruleForTool('query_source', {}, true)).toBe('allowed');
    expect(ruleForTool('query_source', { query_source: 'ask' }, true)).toBe('ask');
    expect(ruleForTool('query_source', { '*': 'ask' }, true)).toBe('ask');
    // Search only reads: Allowed unless a rule says otherwise.
    expect(shown.search).toEqual(['allowed', 'allowed/ask/off']);
    expect(shown.grep_files).toEqual(['allowed', 'allowed/ask/off']);
    // The workspace map only reads: Allowed unless a rule says otherwise (contracts/workspace-map.md).
    expect([shown.workspace_map, shown.describe_folder]).toEqual([['allowed', 'allowed/ask/off'], ['allowed', 'allowed/ask/off']]);
    // Routines: listing reads; making and changing one runs, at most in its maker's mode (contracts/routines.md).
    expect([shown.list_routines, shown.create_routine, shown.update_routine]).toEqual([
      ['allowed', 'allowed/ask/off'],
      ['allowed', 'allowed/ask/off'],
      ['allowed', 'allowed/ask/off'],
    ]);
    // Chats (contracts/product-api.md, "Pin, archive and delete"): reading runs, pins and archives are the person's own, deleting asks.
    expect([shown.list_chats, shown.read_chat, shown.update_chat, shown.delete_chat]).toEqual([
      ['allowed', 'allowed/ask/off'],
      ['allowed', 'allowed/ask/off'],
      ['allowed', 'allowed/ask/off'],
      ['ask', 'ask/off'],
    ]);
    // Comments (contracts/design.md): listing reads; writing them is in the design group, Allowed by default.
    expect([shown.list_comments, shown.add_comment, shown.reply_comment, shown.resolve_comment]).toEqual([
      ['allowed', 'allowed/ask/off'],
      ['allowed', 'allowed/ask/off'],
      ['allowed', 'allowed/ask/off'],
      ['allowed', 'allowed/ask/off'],
    ]);
    // Designs (contracts/design.md): reading is in the read group; every design tool runs by default, kept or rewound like any edit.
    for (const tool of ['design_get_info', 'design_check', 'design_create', 'design_write_html', 'design_update_styles', 'design_delete_nodes', 'design_add_asset']) {
      expect(shown[tool], tool).toEqual(['allowed', 'allowed/ask/off']);
    }
    expect(ruleForTool('design_write_html', {}, false)).toBe('allowed');
    expect(ruleForTool('design_write_html', { design_write_html: 'ask' }, false)).toBe('ask');
    expect(ruleForTool('design_write_html', { '*': 'off' }, false)).toBe('off');
  });

  it('takes only Allowed or Off for fix_file, Allowed when nothing is set, and Ask reads as Allowed', () => {
    // contracts/agent-runs.md, "Fix with agent": the button is the person's ask, so it never makes a card.
    expect([...BUTTON_TOOLS]).toEqual(['fix_file']);
    const shown = Object.fromEntries(toolsByGroup().map((tool) => [tool.tool, [tool.group.id, tool.default, tool.takes.join('/')]]));
    expect(shown.fix_file).toEqual(['write', 'allowed', 'allowed/off']);
    expect(ruleForTool('fix_file', {}, false)).toBe('allowed');
    expect(ruleForTool('fix_file', { '*': 'ask' }, false)).toBe('allowed');
    expect(ruleForTool('fix_file', { fix_file: 'ask' }, false)).toBe('allowed');
    expect(ruleForTool('fix_file', { fix_file: 'off' }, false)).toBe('off');
    expect(ruleForTool('fix_file', { '*': 'off' }, false)).toBe('off');
  });

  it("settles webfetch in a run's rules: Off unless a rule allows it, never Ask", () => {
    expect(settleNoAskTools({})).toEqual({ webfetch: 'off' });
    expect(settleNoAskTools({ '*': 'ask', write_file: 'allowed' })).toEqual({ '*': 'ask', write_file: 'allowed', webfetch: 'off' });
    expect(settleNoAskTools({ webfetch: 'ask' })).toEqual({ webfetch: 'off' });
    // Allowed or Off as set, or following a `*` of Allowed (Full access) or Off.
    expect(settleNoAskTools({ webfetch: 'allowed' })).toEqual({ webfetch: 'allowed' });
    expect(settleNoAskTools({ '*': 'allowed' })).toEqual({ '*': 'allowed' });
    expect(settleNoAskTools({ '*': 'off' })).toEqual({ '*': 'off' });
    expect(ruleForTool('webfetch', {}, false)).toBe('off');
    expect(ruleForTool('webfetch', { '*': 'ask' }, false)).toBe('off');
    expect(ruleForTool('webfetch', { '*': 'allowed' }, false)).toBe('allowed');
    expect(ruleForTool('shell', {}, false)).toBe('allowed');
    expect(ruleForTool('shell', {}, false, 'mac')).toBe('ask');
  });

  it('lets pushes and watching run with no rule; rewriting a pushed branch, opening and commenting on a pull request ask (contracts/github.md, "The push rule")', () => {
    const shown = Object.fromEntries(toolsByGroup().map((tool) => [tool.tool, tool.default]));
    expect(shown).toMatchObject({ git_push: 'allowed', git_force_push: 'ask', watch_pull_request: 'allowed', open_pull_request: 'ask', comment_on_pull_request: 'ask' });
    // They run for the conversation's own branch and its pull request (the gate decides per call), the review tools too
    // (contracts/pull-request-review.md, "Agent tools"); listing threads is a read.
    expect([...OWN_BRANCH_TOOLS]).toEqual(['open_pull_request', 'comment_on_pull_request', 'reply_to_review_comment', 'resolve_review_thread', 'update_pull_request', 'update_pull_request_branch']);
    expect(shown).toMatchObject({ list_review_threads: 'allowed', reply_to_review_comment: 'ask', resolve_review_thread: 'ask', update_pull_request: 'ask', update_pull_request_branch: 'ask' });
    expect(toolsByGroup().find((tool) => tool.tool === 'git_force_push')).toMatchObject({ source: 'sandbox', title: 'Rewrite a pushed branch', takes: ['allowed', 'ask', 'off'] });
    expect(ruleForTool('git_push', {}, false)).toBe('allowed');
    // A rule a person or the workspace saved stays as it is.
    expect(ruleForTool('git_push', { git_push: 'ask' }, false)).toBe('ask');
    expect(ruleForTool('git_push', { git_push: 'off' }, false)).toBe('off');
    expect(ruleForTool('git_push', { '*': 'ask' }, false)).toBe('ask');
    expect(ruleForTool('git_force_push', { '*': 'allowed' }, false)).toBe('allowed');
  });

  it("writes every sandbox tool's rule out for a run, so the runner and a Mac never fall back on their own (contracts/agent-runs.md, \"Rule keys\")", () => {
    const sandbox = { shell: 'allowed', edit: 'allowed', read: 'allowed', webfetch: 'off', git_push: 'allowed', git_force_push: 'ask' };
    expect(writeSandboxRules({})).toEqual(sandbox);
    // A person's Mac asks before commands.
    expect(writeSandboxRules({}, 'mac')).toEqual({ ...sandbox, shell: 'ask' });
    // What is set stays: its own rule, then `*`. glob, grep and skill keep following read.
    expect(writeSandboxRules({ '*': 'ask', shell: 'off', write_file: 'allowed' })).toEqual({
      '*': 'ask',
      write_file: 'allowed',
      shell: 'off',
      edit: 'ask',
      read: 'ask',
      webfetch: 'off',
      git_push: 'ask',
      git_force_push: 'ask',
    });
    expect(writeSandboxRules({ read: 'off' })).not.toHaveProperty('grep');
    expect(writeSandboxRules({ shell: 'allowed' }, 'mac').shell).toBe('allowed');
    expect([stricterRule('allowed', 'ask'), stricterRule('off', 'ask'), stricterRule('allowed', 'allowed')]).toEqual(['ask', 'off', 'allowed']);
  });

  it('runs the changes that can be undone with no rule set; the rest still ask (decided 2026-12-08)', () => {
    expect([...AUTO_BY_DEFAULT]).toEqual([
      'write_file',
      'convert_document',
      'restore_version',
      'create_task',
      'update_task',
      'shell',
      'edit',
      'query_source',
      'start_helpers',
      'generate_image',
      'create_routine',
      'update_routine',
      'update_instructions',
      'remember',
      'save_skill',
      'comment_on_pull_request',
      'reply_to_review_comment',
      'resolve_review_thread',
      'update_pull_request',
      'update_pull_request_branch',
    ]);
    // Those on a pull request run on the conversation's own only (OWN_BRANCH_TOOLS): elsewhere they ask.
    for (const tool of AUTO_BY_DEFAULT) expect(ALLOW_BY_DEFAULT.has(tool), tool).toBe(!OWN_BRANCH_TOOLS.has(tool));
    // Destructive, outward, money and access stay Ask: deleting a chat, merging, secrets, other branches' pull requests,
    // rewriting a pushed branch, and any tool the catalog doesn't know (another MCP server's writes).
    for (const tool of ['delete_chat', 'merge_pull_request', 'use_secret', 'open_pull_request', 'comment_on_pull_request', 'update_pull_request_branch', 'git_force_push', 'linear_create_issue']) {
      expect(ruleForTool(tool, {}, false), tool).toBe('ask');
    }
  });

  it('uses skills under `skill`, saves them by default and asks before deleting one (contracts/skills.md, "The `skill` rule")', () => {
    expect(ruleKeyOf('list_skills')).toBe('skill');
    expect(ruleKeyOf('use_skill')).toBe('skill');
    expect(ruleForTool(ruleKeyOf('use_skill'), {}, true)).toBe('allowed');
    expect(ruleForTool(ruleKeyOf('use_skill'), { skill: 'ask' }, true)).toBe('ask');
    expect(ruleForTool('save_skill', {}, false)).toBe('allowed');
    expect(ruleForTool('delete_skill', {}, false)).toBe('ask');
    // Ask before changes makes saving a skill ask again, as every change that can be undone.
    expect(rulesForMode('ask_before_changes', {}).save_skill).toBe('ask');
    expect(rulesForMode('ask_before_changes', {}).delete_skill).toBeUndefined();
  });

  it('takes only Ask or Off for use_secret: secrets in chats ask each time (contracts/secrets.md)', () => {
    expect([...ASK_ONLY_TOOLS]).toEqual(['use_secret', 'delete_chat', 'merge_pull_request', 'change_plugin_rules']);
    expect(rulesTaken('use_secret')).toEqual(['ask', 'off']);
    expect(defaultRule('use_secret', false)).toBe('ask');
    expect(ruleForTool('use_secret', {}, false)).toBe('ask');
    // Neither a `*` of Allowed (Full access) nor a rule of Allowed opens it; Off holds.
    expect(ruleForTool('use_secret', { '*': 'allowed' }, false)).toBe('ask');
    expect(ruleForTool('use_secret', { use_secret: 'allowed' }, false)).toBe('ask');
    expect(ruleForTool('use_secret', { '*': 'off' }, false)).toBe('off');
    expect(ruleForTool('use_secret', { '*': 'allowed', use_secret: 'off' }, false)).toBe('off');
    // Runs' rules don't list it: the API applies it to the context's secrets.
    expect(settleNoAskTools({})).toEqual({ webfetch: 'off' });
  });

  it('takes only Ask or Off for delete_chat: Full access or a `*` of Allowed never skips its card', () => {
    expect(rulesTaken('delete_chat')).toEqual(['ask', 'off']);
    expect(defaultRule('delete_chat', false)).toBe('ask');
    expect(ruleForTool('delete_chat', {}, false)).toBe('ask');
    expect(ruleForTool('delete_chat', { '*': 'allowed' }, false)).toBe('ask');
    expect(ruleForTool('delete_chat', { delete_chat: 'allowed' }, false)).toBe('ask');
    expect(ruleForTool('delete_chat', { delete_chat: 'off' }, false)).toBe('off');
    expect(toolsByGroup().find((tool) => tool.tool === 'delete_chat')).toMatchObject({ default: 'ask', takes: ['ask', 'off'] });
  });

  it('takes only Ask or Off for change_plugin_rules: nothing opens the tool that opens rules (contracts/plugins.md, "Asked for in a chat")', () => {
    expect(rulesTaken('change_plugin_rules')).toEqual(['ask', 'off']);
    expect(ruleForTool('change_plugin_rules', {}, false)).toBe('ask');
    expect(ruleForTool('change_plugin_rules', { '*': 'allowed' }, false)).toBe('ask');
    expect(ruleForTool('change_plugin_rules', { change_plugin_rules: 'allowed' }, false)).toBe('ask');
    expect(ruleForTool('change_plugin_rules', { change_plugin_rules: 'off' }, false)).toBe('off');
    for (const mode of RUN_MODES) expect(ruleForTool('change_plugin_rules', rulesForMode(mode, {}), false), mode).toBe('ask');
    expect(toolsByGroup().find((tool) => tool.tool === 'change_plugin_rules')).toMatchObject({ default: 'ask', takes: ['ask', 'off'] });
    // Not while a run plans, and never for one kept to a folder or a file.
    expect(planLocks('change_plugin_rules', false)).toBe(true);
    expect(SCOPED_RUN_OFF.change_plugin_rules).toBe('off');
  });

  it('gives a run kept to one folder nothing that people connected: no app account, no database, no GitHub', () => {
    for (const { tool } of [...PLUGIN_TOOLS, ...SOURCE_TOOLS, ...GITHUB_TOOLS]) expect(SCOPED_RUN_OFF[tool], tool).toBe('off');
    for (const tool of ['run_plugin_api', 'get_plugin_result', 'query_source', 'design_bind_data', 'get_pull_request', 'open_pull_request', 'git_push', 'git_force_push']) {
      expect(SCOPED_RUN_OFF[tool], tool).toBe('off');
    }
    // What it works with in its folder goes by the rules of the person it works for.
    for (const tool of ['list_files', 'read_file', 'write_file', 'search_files', 'search', 'restore_version', 'read_document', 'shell']) expect(SCOPED_RUN_OFF, tool).not.toHaveProperty(tool);
  });

  it("starts, reads, messages and stops agents by default (contracts/agent-swarms.md, \"The MCP tools\")", () => {
    const shown = Object.fromEntries(toolsByGroup().map((tool) => [tool.tool, [tool.group.id, tool.default, tool.takes.join('/')]]));
    expect(shown.start_helpers).toEqual(['helpers', 'allowed', 'allowed/ask/off']);
    for (const tool of ['list_helpers', 'get_helper', 'get_helper_result', 'wait_for_helpers', 'message_helper', 'stop_helper']) {
      expect(shown[tool], tool).toEqual(['helpers', 'allowed', 'allowed/ask/off']);
    }
    // A start runs within the lead's own budget and the spend guards; a saved Ask or a `*` of Ask holds.
    expect(ruleForTool('start_helpers', {}, false)).toBe('allowed');
    expect(ruleForTool('start_helpers', { start_helpers: 'ask' }, false)).toBe('ask');
    expect(ruleForTool('start_helpers', { '*': 'ask' }, false)).toBe('ask');
    expect(ruleForTool('message_helper', { '*': 'ask' }, false)).toBe('ask');
    expect(HELPER_TOOLS.map((tool) => tool.title)).toEqual(['Start subagents', 'List subagents', 'Get a subagent', "Get a subagent's result", 'Wait for subagents', 'Message a subagent', 'Stop a subagent']);
    // Screens say subagents, never helpers.
    expect(HELPER_TOOLS.every((tool) => !/helper/i.test(tool.title))).toBe(true);
  });

  it('asks the person and closes a card by default; a merge takes Ask or Off only, and ask_to_merge follows it', () => {
    const shown = Object.fromEntries(toolsByGroup().map((tool) => [tool.tool, [tool.group.id, tool.default, tool.takes.join('/')]]));
    expect(shown.ask_person).toEqual(['post', 'allowed', 'allowed/ask/off']);
    expect(shown.close_card).toEqual(['post', 'allowed', 'allowed/ask/off']);
    expect(shown.merge_pull_request).toEqual(['git', 'ask', 'ask/off']);
    expect(ruleKeyOf('ask_to_merge')).toBe('merge_pull_request');
    expect(ruleKeyOf('write_file')).toBe('write_file');
    // Otterflo never merges on its own: neither Full access nor an Allowed rule skips the card.
    expect(ruleForTool('merge_pull_request', { '*': 'allowed' }, false)).toBe('ask');
    expect(ruleForTool('merge_pull_request', { merge_pull_request: 'allowed' }, false)).toBe('ask');
    expect(ruleForTool('merge_pull_request', { merge_pull_request: 'off' }, false)).toBe('off');
    expect(DECISION_TOOLS.map((tool) => tool.tool)).toEqual(['ask_person', 'close_card', 'merge_pull_request']);
  });
});

describe('what a run that plans first is kept from (contracts/agent-runs.md, "Plan first")', () => {
  it('locks every tool that changes something, on any server or in the sandbox, until its plan is approved', () => {
    for (const tool of ['write_file', 'restore_version', 'create_task', 'update_task', 'shell', 'edit', 'git_push', 'git_force_push', 'start_helpers', 'remember', 'save_skill']) {
      expect(planLocks(tool, false)).toBe(true);
    }
    // ask_to_merge follows merge_pull_request; a tool Otterflo doesn't know that writes is locked too.
    expect(planLocks('ask_to_merge', false)).toBe(true);
    expect(planLocks('linear_create_issue', false)).toBe(true);
  });

  it('keeps what only reads, talking to its person, plugin reads, the web and propose_plan itself', () => {
    // The web tools only read (readOnlyHint), so they need no keeping by name.
    for (const tool of ['read_file', 'search', 'query_source', 'read', 'grep', 'web_search', 'web_fetch']) expect(planLocks(tool, true)).toBe(false);
    for (const tool of ['propose_plan', 'post_message', 'ask_person', 'close_card', 'run_plugin_api', 'webfetch', 'use_secret']) {
      expect(PLAN_KEEPS.has(tool)).toBe(true);
      expect(planLocks(tool, false)).toBe(false);
    }
    // Nothing is kept by a name that only people's tools have, nor by a web tool's name.
    expect([...PLAN_KEEPS].sort()).toEqual(['ask_person', 'close_card', 'post_message', 'propose_plan', 'run_plugin_api', 'use_secret', 'webfetch']);
    expect(planLocks('web_search', false)).toBe(true);
  });

  it('locks generate_image while a run plans: it makes a file and spends money (contracts/model-routing.md, "Images")', () => {
    const tool = TOOL_CATALOG.find((one) => one.tool === 'generate_image');
    expect(tool?.readOnly).toBe(false);
    expect(planLocks('generate_image', false)).toBe(true);
    expect(planningRules({}).generate_image).toBe('off');
    expect(planningRules({ generate_image: 'allowed' }).generate_image).toBe('off');
  });

  it("leaves the tools no run is offered out of a planning run's rules", () => {
    for (const tool of ['fix_file', 'update_chat', 'delete_chat', 'list_chats']) expect(offeredToRuns(tool)).toBe(false);
    for (const tool of ['write_file', 'shell', 'post_message', 'web_search']) expect(offeredToRuns(tool)).toBe(true);
  });
});
