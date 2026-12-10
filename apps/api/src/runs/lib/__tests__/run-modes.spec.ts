import { describe, expect, it } from 'vitest';
import { askRules, planningRules, runRules } from '../run-modes.js';

describe('the rules of a run that plans first (contracts/agent-runs.md, "Plan first")', () => {
  it('turns every tool that changes something Off while it plans, the sandbox tools written out included', () => {
    const after = runRules('auto', {});
    const planning = planningRules(after);
    for (const tool of [
      'write_file',
      'convert_document',
      'restore_version',
      'create_task',
      'update_task',
      'shell',
      'edit',
      'git_push',
      'git_force_push',
      'start_helpers',
      'create_routine',
      'update_routine',
      'update_instructions',
      'remember',
      'save_skill',
      'design_write_html',
      'add_comment',
      'open_pull_request',
      'merge_pull_request',
    ]) {
      expect(planning[tool], tool).toBe('off');
    }
  });

  it('keeps reads, the web, posting, asking and plugin reads as they are after approval', () => {
    const after = runRules('auto', { read_file: 'ask', webfetch: 'allowed' });
    const planning = planningRules(after);
    for (const tool of ['read', 'read_file', 'webfetch', 'query_source', 'post_message', 'ask_person', 'close_card', 'run_plugin_api', 'propose_plan', '*']) {
      expect(planning[tool], tool).toBe(after[tool]);
    }
  });

  it('writes nothing for the tools no run is offered: buttons and chat lists', () => {
    const planning = planningRules(runRules('auto', {}));
    for (const tool of ['fix_file', 'update_chat', 'delete_chat']) expect(planning[tool], tool).toBeUndefined();
  });

  it("leaves the rules after approval as they are, so the switch is to the run's mode", () => {
    const after = runRules('full_access', { shell: 'off' });
    const planning = planningRules(after);
    expect(planning.edit).toBe('off');
    expect(after.edit).toBe('allowed');
    expect(after.shell).toBe('off');
    expect(after['*']).toBe('allowed');
  });
});

describe('the rules of a run in Ask (contracts/agent-runs.md, "Ask")', () => {
  const CHANGES = [
    'write_file',
    'convert_document',
    'restore_version',
    'create_task',
    'update_task',
    'shell',
    'edit',
    'git_push',
    'git_force_push',
    'start_helpers',
    'generate_image',
    'create_routine',
    'update_routine',
    'update_instructions',
    'remember',
    'save_skill',
    'design_write_html',
    'add_comment',
    'open_pull_request',
    'comment_on_pull_request',
    'merge_pull_request',
  ];

  it('makes every tool that changes something ask, written out by name, in every mode', () => {
    for (const mode of ['ask_before_changes', 'accept_edits', 'auto', 'full_access'] as const) {
      const rules = askRules(runRules(mode, {}));
      for (const tool of CHANGES) expect(rules[tool], `${mode}: ${tool}`).toBe('ask');
    }
  });

  it('keeps Off, and what only reads, posts or asks, as the rules have them', () => {
    const before = runRules('auto', { remember: 'off', read_file: 'ask', webfetch: 'allowed', write_file: 'allowed' });
    const rules = askRules(before);
    expect(rules.remember).toBe('off');
    expect(rules.write_file).toBe('ask');
    for (const tool of ['read', 'read_file', 'webfetch', 'query_source', 'post_message', 'ask_person', 'close_card', 'run_plugin_api', 'propose_plan', 'web_search', 'use_secret']) {
      expect(rules[tool], tool).toBe(before[tool]);
    }
  });

  it("asks for a tool the catalog doesn't know that a rule allows: nothing says it only reads", () => {
    const rules = askRules({ linear_create_issue: 'allowed', 'github:*': 'off' });
    expect(rules.linear_create_issue).toBe('ask');
    expect(rules['github:*']).toBe('off');
  });

  it('lowers a `*` of Allowed to Ask, writing out the reads it let run, and the tools that follow `read`', () => {
    const before = runRules('full_access', { read: 'off' });
    expect(before['*']).toBe('allowed');
    const rules = askRules(before);
    expect(rules['*']).toBe('ask');
    expect(rules.read_file).toBe('allowed');
    expect(rules.list_files).toBe('allowed');
    expect(rules.webfetch).toBe('allowed');
    expect(rules.read).toBe('off');
    expect(rules.glob).toBe('off');
    expect(rules.skill).toBe('off');
    expect(rules.shell).toBe('ask');
    // A `*` of Off or Ask stays as it is.
    expect(askRules({ '*': 'off' })['*']).toBe('off');
    expect(askRules({ '*': 'ask' })['*']).toBe('ask');
  });

  it('writes nothing for the tools no run is offered, and is what plan first switches to once approved', () => {
    const after = askRules(runRules('auto', {}));
    for (const tool of ['fix_file', 'update_chat', 'delete_chat']) expect(after[tool], tool).toBeUndefined();
    const planning = planningRules(after);
    for (const tool of CHANGES) expect(planning[tool], tool).toBe('off');
    expect(planning.read_file).toBe(after.read_file);
  });
});
