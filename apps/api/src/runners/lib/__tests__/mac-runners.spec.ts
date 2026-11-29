import { describe, expect, it } from 'vitest';
import {
  claudeCodeOf,
  cleanClaudeCode,
  cleanMacAccounts,
  MAC_AGENTS,
  macAccountsOf,
  macAgentNames,
  macAgentOf,
  macAwayMessage,
  macLostRunMessage,
  macTurnedOffMessage,
  ROUTINES_NEVER_ON_A_MAC,
} from '../runner-types.js';

describe("a Mac's Claude Code, as its heartbeat reports it", () => {
  it('keeps the version, plan and email when each has its shape, and nothing else', () => {
    expect(cleanClaudeCode({ version: '2.1.323', plan: 'max', email: 'alex@acme.example', token: 'sk-ant-oat01-secret' })).toEqual({
      version: '2.1.323',
      plan: 'max',
      email: 'alex@acme.example',
    });
    expect(cleanClaudeCode({ version: '2.1 rc; rm -rf', plan: 'x'.repeat(41), email: 'not an email' })).toEqual({ version: null, plan: null, email: null });
    expect(cleanClaudeCode({ plan: ' Team plan ' })).toEqual({ version: null, plan: 'Team plan', email: null });
    expect(cleanClaudeCode(null)).toBeNull();
    expect(cleanClaudeCode(['max'])).toBeNull();
    expect(cleanClaudeCode('max')).toBeNull();
  });

  it('reads a stored one defensively', () => {
    expect(claudeCodeOf({ agents: ['claude-code'], claudeCode: { version: '2.1.323', plan: 'pro' } })).toEqual({ version: '2.1.323', plan: 'pro', email: null });
    expect(claudeCodeOf({})).toBeNull();
    expect(claudeCodeOf(null)).toBeNull();
  });
});

describe("the agents a Mac runs, and their accounts", () => {
  it('runs Claude Code and Codex, each on its own plan, tasks and chats', () => {
    expect(MAC_AGENTS.map((agent) => [agent.harness, agent.model.provider, agent.plan])).toEqual([
      ['claude-code', 'anthropic', 'Your Claude plan'],
      ['codex', 'openai', 'Your ChatGPT plan'],
    ]);
    expect(macAgentOf('codex')?.kinds).toEqual(['task', 'chat']);
    expect(macAgentOf('opencode')).toBeUndefined();
    expect(macAgentOf(null)).toBeUndefined();
    expect(macAgentNames()).toBe('Claude Code or Codex');
  });

  it("keeps each listed agent's version, plan, email and sign-in method, and nothing else", () => {
    const accounts = cleanMacAccounts(
      {
        'claude-code': { version: '2.1.323', plan: 'Max', email: 'alex@acme.example', method: 'claude.ai', token: 'sk-ant-oat01-secret' },
        codex: { version: '0.171.0', plan: 'Plus', email: 'alex@acme.example', method: 'chatgpt', accessToken: 'eyJ-secret', refresh_token: 'x' },
        opencode: { version: '2.3.2' },
      },
      null,
      ['claude-code', 'codex'],
    );
    expect(accounts).toEqual({
      'claude-code': { version: '2.1.323', plan: 'Max', email: 'alex@acme.example', method: 'claude.ai' },
      codex: { version: '0.171.0', plan: 'Plus', email: 'alex@acme.example', method: 'chatgpt' },
    });
    expect(JSON.stringify(accounts)).not.toMatch(/secret|eyJ/);
    // Only what `agents` lists: an agent without its adapter reports no account.
    expect(Object.keys(cleanMacAccounts({ codex: { plan: 'Plus' } }, null, ['claude-code']))).toEqual([]);
    expect(cleanMacAccounts({ codex: { plan: 'Plus', method: 'api key; rm' } }, null, ['codex'])).toEqual({
      codex: { version: null, plan: 'Plus', email: null, method: null },
    });
    expect(cleanMacAccounts(['codex'], 'max', ['codex'])).toEqual({});
  });

  it("takes an older app's claudeCode as Claude Code's account", () => {
    expect(cleanMacAccounts(undefined, { version: '2.1.323', plan: 'max' }, ['claude-code'])).toEqual({
      'claude-code': { version: '2.1.323', plan: 'max', email: null, method: null },
    });
    // A newer app's accounts win over its claudeCode.
    expect(cleanMacAccounts({ 'claude-code': { plan: 'Pro' } }, { plan: 'max' }, ['claude-code'])['claude-code']?.plan).toBe('Pro');
  });

  it('reads stored accounts, and a row stored before them', () => {
    const stored = { agents: ['claude-code', 'codex'], accounts: { codex: { version: '0.171.0', plan: 'Plus', email: null, method: 'apiKey' } } };
    expect(macAccountsOf(stored)).toEqual({ codex: { version: '0.171.0', plan: 'Plus', email: null, method: 'apiKey' } });
    expect(claudeCodeOf(stored)).toBeNull();
    expect(claudeCodeOf({ agents: ['claude-code'], accounts: { 'claude-code': { version: '2.1.323', plan: 'Max', email: null, method: 'claude.ai' } } })).toEqual({
      version: '2.1.323',
      plan: 'Max',
      email: null,
    });
    expect(macAccountsOf({ agents: [], claudeCode: { plan: 'max' } })).toEqual({ 'claude-code': { version: null, plan: 'max', email: null, method: null } });
    expect(macAccountsOf(null)).toBeNull();
  });
});

describe("a Mac's words", () => {
  it('says what happened to its runs in plain words', () => {
    expect(macAwayMessage("Alex's Mac")).toBe("Alex's Mac was away for a day, so this run ended. Start it again, or run it in Otterflo cloud.");
    expect(macTurnedOffMessage("Alex's Mac")).toBe("Run my tasks on this Mac was turned off on Alex's Mac, so this run ended.");
    expect(macLostRunMessage("Alex's Mac")).toBe("The Otterflo app on Alex's Mac restarted or lost this run. Start the run again.");
    expect(ROUTINES_NEVER_ON_A_MAC).toBe("Routines never run on someone's Mac. They run in Otterflo cloud or on one of the workspace's runners.");
  });
});
