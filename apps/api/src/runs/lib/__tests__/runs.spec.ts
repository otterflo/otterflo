import { describe, expect, it } from 'vitest';
import { mcpCredentialFromHeaders } from '../../../auth/lib/api-key-header.js';
import { deriveRunTokenKey, signRunToken, verifyRunToken } from '../../../auth/lib/run-token.js';
import { approvalDetails, approvalTitle, redactInput } from '../../../mcp/lib/approval-text.js';
import { duration } from '../../../mcp/services/mcp-approvals.service.js';
import { deriveProviderKeyKek, openProviderKey, sealProviderKey } from '../../../model-providers/lib/provider-key-crypto.js';
import { ruleForTool } from '../../../tool-rules/lib/tool-catalog.js';
import { mergeRules } from '../../../tool-rules/services/tool-rules.service.js';
import { cleanApproval, cleanChangedFiles, cleanUsage } from '../run-event-data.js';
import { parseRunEventEntry, parseSince, sseFrame } from '../run-events.js';
import { cappedMode, modeRank, rulesForMode } from '../run-modes.js';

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

  it('puts the run mode on top: it only lets more run, and Off holds', () => {
    const rules = { write_file: 'ask', restore_version: 'off', read_file: 'allowed' } as const;
    expect(rulesForMode('ask_before_changes', rules)).toEqual(rules);
    // Accept edits: file and task edits, and the sandbox's edit tool; not the sandbox's shell.
    expect(rulesForMode('accept_edits', rules)).toEqual({
      write_file: 'allowed',
      restore_version: 'off',
      read_file: 'allowed',
      create_task: 'allowed',
      update_task: 'allowed',
      edit: 'allowed',
    });
    expect(rulesForMode('accept_edits', { write_file: 'off', shell: 'ask' })).toEqual({
      write_file: 'off',
      shell: 'ask',
      create_task: 'allowed',
      update_task: 'allowed',
      edit: 'allowed',
    });
    expect(rulesForMode('accept_edits', { edit: 'off' })).toMatchObject({ edit: 'off' });
    expect(rulesForMode('full_access', { ...rules, '*': 'ask' })).toEqual({ write_file: 'allowed', restore_version: 'off', read_file: 'allowed', '*': 'allowed' });
    // When the workspace turns everything off by default, a mode can't open anything.
    expect(rulesForMode('full_access', { '*': 'off', write_file: 'ask' })).toEqual({ '*': 'off', write_file: 'ask' });
    expect(rulesForMode('accept_edits', { '*': 'off' })).toEqual({ '*': 'off' });
  });

  it('caps a mode at the workspace highest one', () => {
    expect(cappedMode('full_access', 'accept_edits')).toBe('accept_edits');
    expect(cappedMode('ask_before_changes', 'full_access')).toBe('ask_before_changes');
    expect(cappedMode('accept_edits', 'accept_edits')).toBe('accept_edits');
    expect(modeRank('ask_before_changes')).toBeLessThan(modeRank('accept_edits'));
    expect(modeRank('accept_edits')).toBeLessThan(modeRank('full_access'));
  });

  it('finds the rule of a tool as the agent worker does: its own, then *, then read-only tools allowed', () => {
    expect(ruleForTool('read_file', {}, true)).toBe('allowed');
    expect(ruleForTool('write_file', {}, false)).toBe('ask');
    expect(ruleForTool('read_file', { '*': 'ask' }, true)).toBe('ask');
    expect(ruleForTool('write_file', { write_file: 'allowed', '*': 'off' }, false)).toBe('allowed');
    expect(ruleForTool('restore_version', { '*': 'off' }, false)).toBe('off');
  });
});

describe('approval cards for calls the MCP server holds', () => {
  it('says what the agent wants in plain words, with secrets removed', () => {
    expect(approvalTitle('write_file', { path: '/Marketing/Spring launch/plan.md' })).toBe('Save plan.md');
    expect(approvalDetails('OpenCode', 'write_file', { path: '/Marketing/plan.md' })).toBe('OpenCode wants to save /Marketing/plan.md.');
    expect(approvalTitle('restore_version', { path: '/General/a.md', version: 2 })).toBe('Restore a.md to version 2');
    expect(approvalDetails('OpenCode', 'create_task', { title: 'Ship it' })).toBe('OpenCode wants to create the task "Ship it".');
    expect(approvalTitle('send_invoice', {})).toBe('Send invoice');
    expect(approvalDetails('Codex', 'send_invoice', {})).toBe('Codex wants to use Send invoice.');
    const input = redactInput({ path: '/a.md', apiKey: 'sk-1', nested: { password: 'p', ok: 1 }, content: 'x'.repeat(3000) });
    expect(input).toMatchObject({ path: '/a.md', apiKey: '[removed]', nested: { password: '[removed]', ok: 1 } });
    expect(String(input.content)).toMatch(/… \(3000 characters in all\)$/);
  });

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

  it('cleans what the worker sends', () => {
    expect(cleanUsage({ inputTokens: 10.7, outputTokens: -1, costCents: 1.234567 })).toEqual({ inputTokens: 10, outputTokens: 0, costCents: 1.2346 });
    expect(cleanUsage({ inputTokens: 1, outputTokens: 1, costCents: null })).toEqual({ inputTokens: 1, outputTokens: 1, costCents: null });
    expect(cleanChangedFiles(['/General/a.md', '/General/a.md', 'relative.md', 3])).toEqual(['/General/a.md']);
    expect(cleanApproval({ id: 'not-a-uuid', tool: 'write_file' })).toBeNull();
    expect(cleanApproval({ id: runId, tool: 'write_file', input: { content: 'x'.repeat(70_000) } })).toMatchObject({
      title: 'write_file',
      input: { note: 'The input was too large to show.' },
    });
  });
});
