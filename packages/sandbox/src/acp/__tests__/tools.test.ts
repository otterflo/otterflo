import { describe, expect, it } from 'vitest';
import { acpToolRef, pickOption } from '../tools.js';

const servers = [{ name: 'otterflo' }, { name: 'github' }];

describe('acpToolRef', () => {
  it('reads MCP tool names the way each agent writes them', () => {
    expect(acpToolRef({ name: 'otterflo_read_file', kind: 'other' }, servers)).toEqual({ ruleKey: 'read_file', tool: { name: 'read_file', server: 'otterflo' } });
    expect(acpToolRef({ name: 'mcp__github__create_issue' }, servers)).toEqual({ ruleKey: 'create_issue', tool: { name: 'create_issue', server: 'github' } });
    expect(acpToolRef({ title: 'mcp__otterflo__write_file', kind: 'other' }, servers).tool).toEqual({ name: 'write_file', server: 'otterflo' });
  });

  it('knows built-in tool names across agents', () => {
    expect(acpToolRef({ name: 'Bash' }, servers)).toEqual({ ruleKey: 'shell', tool: { name: 'shell', server: 'sandbox' } });
    expect(acpToolRef({ name: 'Write' }, servers)).toEqual({ ruleKey: 'edit', tool: { name: 'write', server: 'sandbox' } });
    expect(acpToolRef({ name: 'apply_patch' }, servers)).toEqual({ ruleKey: 'edit', tool: { name: 'patch', server: 'sandbox' } });
    expect(acpToolRef({ name: 'Glob' }, servers).ruleKey).toBe('glob');
  });

  it('falls back to the ACP tool kind, then to the agent’s own name', () => {
    expect(acpToolRef({ title: 'Running tests', kind: 'execute' }, servers).ruleKey).toBe('shell');
    expect(acpToolRef({ title: 'Reading', kind: 'read' }, servers).ruleKey).toBe('read');
    expect(acpToolRef({ title: 'Fetching', kind: 'fetch' }, servers).ruleKey).toBe('webfetch');
    expect(acpToolRef({ name: 'todo_write', kind: 'other' }, servers)).toEqual({ ruleKey: 'todo_write', tool: { name: 'todo_write', server: 'agent' } });
  });
});

describe('pickOption', () => {
  const options = [
    { optionId: 'always', kind: 'allow_always' as const, name: 'Always' },
    { optionId: 'no', kind: 'reject_always' as const, name: 'Never' },
  ];
  it('falls back to the closest kind the agent offers', () => {
    expect(pickOption(options, 'allow_once')?.optionId).toBe('always');
    expect(pickOption(options, 'reject_once')?.optionId).toBe('no');
    expect(pickOption([], 'allow_once')).toBeUndefined();
  });
});
