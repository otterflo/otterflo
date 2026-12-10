import { describe, expect, it } from 'vitest';
import { planningRules, runRules } from '../run-modes.js';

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
