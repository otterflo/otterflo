import { describe, expect, it } from 'vitest';
import { ruleFor } from '../../opencode/permissions.js';
import { APPROVAL_PRESETS, rulesForPreset } from '../../presets.js';
import { createHarness, HARNESS_IDS } from '../../harnesses.js';
import { FakeSandboxProvider } from '../../testing/fake-sandbox.js';
import { codexMode } from '../acp-agents.js';
import { claudeManagedSettings } from '../claude.js';

const servers = [{ name: 'otterflo' }];

describe('claudeManagedSettings', () => {
  it('puts each tool in one list, so deny-then-ask-then-allow keeps the run’s rules', () => {
    const settings = claudeManagedSettings({ '*': 'allowed', shell: 'ask', webfetch: 'off', write_file: 'ask', 'otterflo:restore_version': 'off' }, servers) as {
      permissions: { allow: string[]; ask: string[]; deny: string[] };
    };
    expect(settings.permissions.allow).toEqual(['Edit', 'Write', 'NotebookEdit', 'Read', 'Glob', 'Grep', 'WebSearch', 'Skill']);
    expect(settings.permissions.ask).toEqual(['Bash', 'mcp__otterflo__write_file']);
    expect(settings.permissions.deny).toEqual(['WebFetch', 'mcp__otterflo__restore_version', 'AskUserQuestion']);
  });

  it('writes a server-wide allow, but never a server-wide ask or deny', () => {
    const allowed = claudeManagedSettings({ '*': 'ask', 'otterflo:*': 'allowed' }, servers) as { permissions: { allow: string[] } };
    expect(allowed.permissions.allow).toContain('mcp__otterflo__*');
    const off = claudeManagedSettings({ '*': 'ask', 'otterflo:*': 'off', 'otterflo:read_file': 'allowed' }, servers) as { permissions: { allow: string[]; deny: string[] } };
    expect(off.permissions.deny).toEqual(['AskUserQuestion']);
    expect(off.permissions.allow).toContain('mcp__otterflo__read_file');
  });

  it('turns off bypass and auto modes, and ignores project rules and hooks', () => {
    expect(claudeManagedSettings({}, [])).toMatchObject({
      permissions: { defaultMode: 'default', disableBypassPermissionsMode: 'disable', disableAutoMode: 'disable' },
      allowManagedPermissionRulesOnly: true,
      allowManagedHooksOnly: true,
    });
  });
});

describe('codexMode', () => {
  it('asks before edits unless commands, edits and web access are all allowed', () => {
    expect(codexMode({ '*': 'ask' })).toBe('read-only');
    expect(codexMode({ '*': 'allowed', shell: 'ask' })).toBe('read-only');
    expect(codexMode({ shell: 'allowed', edit: 'allowed', webfetch: 'allowed' })).toBe('workspace-write');
  });
});

describe('ruleFor', () => {
  it('looks up the most specific rule first', () => {
    const rules = { '*': 'ask' as const, read: 'allowed' as const, bash: 'off' as const, 'otterflo:write_file': 'off' as const, write_file: 'allowed' as const };
    expect(ruleFor({ ruleKey: 'grep', tool: { name: 'grep', server: 'sandbox' } }, rules)).toBe('allowed');
    expect(ruleFor({ ruleKey: 'shell', tool: { name: 'shell', server: 'sandbox' } }, rules)).toBe('off');
    expect(ruleFor({ ruleKey: 'write_file', tool: { name: 'write_file', server: 'otterflo' } }, rules)).toBe('off');
    expect(ruleFor({ ruleKey: 'write_file', tool: { name: 'write_file', server: 'github' } }, rules)).toBe('allowed');
    expect(ruleFor({ ruleKey: 'mystery', tool: { name: 'mystery', server: 'agent' } }, {})).toBe('ask');
  });
});

describe('run modes', () => {
  it('maps the three modes onto rules', () => {
    expect(APPROVAL_PRESETS['ask-before-changes']).toMatchObject({ '*': 'ask', read: 'allowed', read_file: 'allowed' });
    expect(APPROVAL_PRESETS['accept-edits']).toMatchObject({ '*': 'ask', edit: 'allowed', read: 'allowed' });
    expect(APPROVAL_PRESETS['full-access']).toEqual({ '*': 'allowed' });
  });

  it('keeps the workspace’s Off rules on top of any preset', () => {
    expect(rulesForPreset('full-access', { shell: 'off', '*': 'ask' })).toEqual({ '*': 'allowed', shell: 'off' });
    expect(rulesForPreset('ask-before-changes', { write_file: 'allowed' })).toMatchObject({ '*': 'ask', write_file: 'allowed', read: 'allowed' });
    expect(rulesForPreset('full-access', { '*': 'off', read: 'allowed' })).toEqual({ '*': 'off', read: 'allowed' });
  });
});

describe('createHarness', () => {
  it('has a harness for each built id, and none for the rest', () => {
    const sandboxes = new FakeSandboxProvider();
    expect(HARNESS_IDS.map((id) => createHarness(id, { sandboxes })?.id)).toEqual(['opencode', 'claude-code', 'codex']);
    expect(createHarness('opencode', { sandboxes })?.constructor.name).toBe('OpencodeHarness');
    expect(createHarness('opencode', { sandboxes, opencode: 'acp' })?.constructor.name).toBe('AcpHarness');
    expect(createHarness('cursor', { sandboxes })).toBeUndefined();
  });
});
