import { describe, expect, it } from 'vitest';
import { mcpCredentialFromHeaders } from '../../../auth/lib/api-key-header.js';
import { deriveRunTokenKey, signRunToken, verifyRunToken } from '../../../auth/lib/run-token.js';
import { duration } from '../../../mcp/services/mcp-approvals.service.js';
import { deriveProviderKeyKek, openProviderKey, sealProviderKey } from '../../../model-providers/lib/provider-key-crypto.js';
import { AUTO_BY_DEFAULT, ruleForTool } from '../../../tool-rules/lib/tool-catalog.js';
import { mergeRules } from '../../../tool-rules/services/tool-rules.service.js';
import { cleanApproval, cleanChangedFiles, cleanUsage } from '../run-event-data.js';
import { parseRunEventEntry, parseSince, sseFrame } from '../run-events.js';
import { cappedMode, macRules, modeRank, rulesForMode, runRules } from '../run-modes.js';
import { DEFAULT_RUN_MODE } from '../run-types.js';

const runId = '3f8e1c2a-0000-4000-8000-000000000001';

describe('run tokens', () => {
  const key = deriveRunTokenKey('a-secret-that-is-at-least-32-characters');
  const claims = {
    v: 1 as const,
    run: runId,
    sub: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41',
    ws: '6f1c3d20-0000-4000-8000-000000000001',
    act: { id: 'otterflo', name: 'Otterflo' },
    exp: Math.floor(Date.now() / 1000) + 600,
  };

  it('round-trips, and refuses tampered, foreign and expired tokens', () => {
    const token = signRunToken(claims, key);
    expect(token).toMatch(/^ofr_/);
    expect(verifyRunToken(token, key)).toEqual(claims);
    const [payload, signature] = token.slice(4).split('.');
    const forged = `ofr_${Buffer.from(JSON.stringify({ ...claims, sub: 'someone-else' })).toString('base64url')}.${signature}`;
    expect(() => verifyRunToken(forged, key)).toThrow('Bad signature');
    expect(() => verifyRunToken(token, deriveRunTokenKey('another-secret-that-is-32-characters-long'))).toThrow('Bad signature');
    expect(() => verifyRunToken(signRunToken({ ...claims, exp: 1 }, key), key)).toThrow('Expired');
    expect(() => verifyRunToken(`ofr_${payload}`, key)).toThrow('Malformed');
    expect(() => verifyRunToken('ofk_abc', key)).toThrow('Not a run token');
  });

  it('is an MCP credential, next to API keys', () => {
    expect(mcpCredentialFromHeaders({ authorization: 'Bearer ofr_abc.def' })).toBe('ofr_abc.def');
    expect(mcpCredentialFromHeaders({ authorization: 'Bearer ofk_abc' })).toBe('ofk_abc');
    expect(mcpCredentialFromHeaders({ 'x-api-key': 'ofr_abc' })).toBeNull();
    expect(mcpCredentialFromHeaders({ authorization: 'Bearer eyJ.session' })).toBeNull();
  });
});

describe('model provider keys', () => {
  it('are sealed per provider and secret', () => {
    const kek = deriveProviderKeyKek('a-secret-that-is-at-least-32-characters');
    const sealed = sealProviderKey('sk-ant-0123', kek, 'provider-1');
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('sk-ant');
    expect(openProviderKey(sealed, kek, 'provider-1')).toBe('sk-ant-0123');
    expect(() => openProviderKey(sealed, kek, 'provider-2')).toThrow();
    expect(() => openProviderKey(sealed, deriveProviderKeyKek('another-secret-that-is-32-characters-long'), 'provider-1')).toThrow();
  });
});

describe('tool rules', () => {
  it("puts a person's rules over the workspace's, except Off", () => {
    expect(mergeRules({}, {})).toEqual({});
    expect(mergeRules({ write_file: 'ask', delete_file: 'off', '*': 'ask' }, { write_file: 'allowed', delete_file: 'allowed', read_file: 'ask' })).toEqual({
      write_file: 'allowed',
      delete_file: 'off',
      read_file: 'ask',
      '*': 'ask',
    });
    // A workspace-wide Off holds over personal rules too.
    expect(mergeRules({ '*': 'off' }, { write_file: 'allowed' })).toEqual({ write_file: 'off', '*': 'off' });
  });

  it('puts the run mode on top: Auto keeps the rules, the strict modes ask as before Auto, and Off holds', () => {
    const rules = { write_file: 'ask', restore_version: 'off', read_file: 'allowed' } as const;
    // Auto, the default: the rules as they are, with the catalog's defaults for the rest.
    expect(rulesForMode('auto', rules)).toEqual(rules);
    // Ask before changes: every tool that became Auto asks unless a rule of its own says otherwise.
    const asked = Object.fromEntries(AUTO_BY_DEFAULT.map((tool) => [tool, 'ask']));
    expect(rulesForMode('ask_before_changes', rules)).toEqual({ ...asked, ...rules });
    expect(rulesForMode('ask_before_changes', { shell: 'allowed' })).toMatchObject({ shell: 'allowed', edit: 'ask', start_helpers: 'ask' });
    // A workspace's own `*` decides for those tools, as before.
    expect(rulesForMode('ask_before_changes', { '*': 'allowed' })).toEqual({ '*': 'allowed' });
    // Accept edits: file and task edits (convert_document saves a file), and the sandbox's edit tool; not the sandbox's shell.
    expect(rulesForMode('accept_edits', rules)).toEqual({
      ...asked,
      write_file: 'allowed',
      restore_version: 'off',
      read_file: 'allowed',
      convert_document: 'allowed',
      create_task: 'allowed',
      update_task: 'allowed',
      edit: 'allowed',
    });
    expect(rulesForMode('accept_edits', { write_file: 'off', shell: 'ask' })).toEqual({
      ...asked,
      write_file: 'off',
      shell: 'ask',
      convert_document: 'allowed',
      create_task: 'allowed',
      update_task: 'allowed',
      edit: 'allowed',
    });
    expect(rulesForMode('accept_edits', {})).toMatchObject({ shell: 'ask', restore_version: 'ask', query_source: 'ask', comment_on_pull_request: 'ask' });
    expect(rulesForMode('accept_edits', { edit: 'off' })).toMatchObject({ edit: 'off' });
    expect(rulesForMode('full_access', { ...rules, '*': 'ask' })).toEqual({ write_file: 'allowed', restore_version: 'off', read_file: 'allowed', '*': 'allowed' });
    // When the workspace turns everything off by default, a mode can't open anything.
    expect(rulesForMode('full_access', { '*': 'off', write_file: 'ask' })).toEqual({ '*': 'off', write_file: 'ask' });
    expect(rulesForMode('accept_edits', { '*': 'off' })).toEqual({ '*': 'off' });
    expect(rulesForMode('ask_before_changes', { '*': 'off' })).toEqual({ '*': 'off' });
  });

  it("gives a run its mode, webfetch settled and every sandbox tool's rule, by where it works", () => {
    expect(runRules('auto', {})).toEqual({ shell: 'allowed', edit: 'allowed', read: 'allowed', webfetch: 'off', git_push: 'allowed', git_force_push: 'ask' });
    expect(runRules('auto', {}, 'mac')).toMatchObject({ shell: 'ask', edit: 'allowed' });
    expect(runRules('ask_before_changes', {})).toMatchObject({ shell: 'ask', edit: 'ask', write_file: 'ask', git_push: 'allowed' });
    expect(runRules('accept_edits', {})).toMatchObject({ shell: 'ask', edit: 'allowed', write_file: 'allowed' });
    expect(runRules('full_access', { shell: 'off' }, 'mac')).toMatchObject({ '*': 'allowed', shell: 'off', edit: 'allowed', webfetch: 'allowed', git_force_push: 'allowed' });
  });

  it("splits a Mac run's edits: the drive's and its worktree's by `driveEdits`, elsewhere the stricter of edit and shell", () => {
    const mac = { sandbox: { kind: 'mac' as const, runnerId: 'r1' } };
    expect(macRules(mac, runRules('auto', {}, 'mac'))).toMatchObject({ driveEdits: 'allowed', rules: { edit: 'ask', shell: 'ask' } });
    expect(macRules(mac, runRules('full_access', {}, 'mac'))).toMatchObject({ driveEdits: 'allowed', rules: { edit: 'allowed', shell: 'allowed' } });
    expect(macRules(mac, runRules('ask_before_changes', {}, 'mac'))).toMatchObject({ driveEdits: 'ask', rules: { edit: 'ask' } });
    expect(macRules(mac, runRules('auto', { edit: 'off' }, 'mac'))).toMatchObject({ driveEdits: 'off', rules: { edit: 'off' } });
    // A sandbox's run gets its rules as they are, with no driveEdits.
    expect(macRules({ sandbox: { kind: 'docker' } }, runRules('auto', {}))).toEqual({ rules: runRules('auto', {}) });
  });

  it('caps a mode at the workspace highest one', () => {
    expect(cappedMode('full_access', 'accept_edits')).toBe('accept_edits');
    expect(cappedMode('ask_before_changes', 'full_access')).toBe('ask_before_changes');
    expect(cappedMode('accept_edits', 'accept_edits')).toBe('accept_edits');
    expect(modeRank('ask_before_changes')).toBeLessThan(modeRank('accept_edits'));
    expect(modeRank('accept_edits')).toBeLessThan(modeRank('auto'));
    expect(modeRank('auto')).toBeLessThan(modeRank('full_access'));
    // Auto is the default, lowered where a workspace allows less.
    expect(DEFAULT_RUN_MODE).toBe('auto');
    expect(cappedMode(DEFAULT_RUN_MODE, 'accept_edits')).toBe('accept_edits');
  });

  it('finds the rule of a tool as the runner does: its own, then *, then read-only tools allowed', () => {
    expect(ruleForTool('read_file', {}, true)).toBe('allowed');
    expect(ruleForTool('write_file', {}, false)).toBe('allowed');
    expect(ruleForTool('delete_chat', {}, false)).toBe('ask');
    expect(ruleForTool('read_file', { '*': 'ask' }, true)).toBe('ask');
    expect(ruleForTool('write_file', { write_file: 'allowed', '*': 'off' }, false)).toBe('allowed');
    expect(ruleForTool('restore_version', { '*': 'off' }, false)).toBe('off');
  });
});

describe('approval cards for calls the MCP server holds', () => {
  it('names timeouts plainly', () => {
    expect(duration(300)).toBe('5 minutes');
    expect(duration(60)).toBe('1 minute');
    expect(duration(3)).toBe('3 seconds');
    expect(duration(90)).toBe('90 seconds');
  });
});

describe('run events', () => {
  it('parses stream entries and skips what it cannot use', () => {
    expect(parseRunEventEntry(['runId', runId, 'type', 'message.delta', 'data', '{"text":"Hi"}'])).toEqual({
      event: { runId, type: 'message.delta', data: { text: 'Hi' } },
    });
    expect(parseRunEventEntry(['runId', runId, 'type', 'run.started'])).toEqual({ event: { runId, type: 'run.started', data: {} } });
    expect(parseRunEventEntry(['runId', 'nope', 'type', 'run.started'])).toEqual({ skip: 'no runId' });
    expect(parseRunEventEntry(['runId', runId, 'type', 'run.exploded'])).toMatchObject({ skip: expect.stringMatching(/unknown type/) });
    expect(parseRunEventEntry(['runId', runId, 'type', 'run.started', 'data', '[1]'])).toEqual({ skip: 'data is not an object' });
  });

  it('writes server-sent events and reads cursors', () => {
    expect(sseFrame({ runId, seq: 7, type: 'step.started', data: { title: 'Read plan.md' } })).toBe(
      'id: 7\nevent: step.started\ndata: {"seq":7,"title":"Read plan.md"}\n\n',
    );
    expect(parseSince('12')).toBe(12);
    expect(parseSince(' 3 ')).toBe(3);
    expect(parseSince('-1')).toBe(0);
    expect(parseSince(undefined)).toBe(0);
    expect(parseSince(['5'])).toBe(5);
  });

  it('cleans what the runner sends', () => {
    expect(cleanUsage({ inputTokens: 10.7, outputTokens: -1, costCents: 1.234567 })).toEqual({ inputTokens: 10, outputTokens: 0, costCents: 1.2346 });
    expect(cleanUsage({ inputTokens: 1, outputTokens: 1, costCents: null })).toEqual({ inputTokens: 1, outputTokens: 1, costCents: null });
    expect(cleanChangedFiles(['/General/a.md', '/General/a.md', 'relative.md', 3])).toEqual(['/General/a.md']);
    expect(cleanApproval({ id: 'not-a-uuid', tool: 'write_file' })).toBeNull();
    expect(cleanApproval({ id: runId, tool: 'write_file', input: { content: 'x'.repeat(70_000) } })).toMatchObject({
      title: 'write_file',
      input: { content: `${'x'.repeat(65_497)}…`, inputTruncated: true },
    });
  });
});
