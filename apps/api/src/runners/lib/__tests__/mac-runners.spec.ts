import { describe, expect, it } from 'vitest';
import {
  claudeCodeOf,
  cleanClaudeCode,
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

describe("a Mac's words", () => {
  it('says what happened to its runs in plain words', () => {
    expect(macAwayMessage("Alex's Mac")).toBe("Alex's Mac was away for a day, so this run ended. Start it again, or run it in Otterflo cloud.");
    expect(macTurnedOffMessage("Alex's Mac")).toBe("Run my tasks on this Mac was turned off on Alex's Mac, so this run ended.");
    expect(macLostRunMessage("Alex's Mac")).toBe("The Otterflo app on Alex's Mac restarted or lost this run. Start the run again.");
    expect(ROUTINES_NEVER_ON_A_MAC).toBe("Routines never run on someone's Mac. They run in Otterflo cloud or on one of the workspace's runners.");
  });
});
