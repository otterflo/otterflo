import { describe, expect, it } from 'vitest';
import { agentsOf, awaySeconds, presence, repoRunsOf, runnerPlace, type RunnerPlaceRow, signedIn } from '../runner-rows.js';

const NOW = Date.parse('2026-11-28T12:00:00Z');
const row = (overrides: Partial<RunnerPlaceRow> = {}): RunnerPlaceRow => ({
  id: '3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11',
  name: "Alex's MacBook Pro",
  kind: 'mac',
  personal_user_id: 'u',
  members: false,
  last_seen_at: new Date(NOW - 5_000),
  serves: { agents: ['claude-code', 'opencode'] },
  ...overrides,
});
const claude = { name: 'Claude Code', harness: 'claude-code', runnable: true };

describe('runners as places', () => {
  it('is away when offline, or at once when a Mac said it sleeps', () => {
    expect(presence(row(), NOW)).toBe('here');
    expect(presence(row({ last_seen_at: new Date(NOW - 61_000) }), NOW)).toBe('offline');
    expect(presence(row({ serves: { state: 'sleeping' } }), NOW)).toBe('asleep');
    expect(presence(row({ serves: { state: 'quitting' } }), NOW)).toBe('offline');
    // A workspace runner's state is ignored.
    expect(presence(row({ kind: 'workspace', serves: { state: 'sleeping' } }), NOW)).toBe('here');
    expect(awaySeconds(row({ last_seen_at: new Date(NOW - 130_000) }), NOW)).toBe(130);
    expect(awaySeconds(row(), NOW)).toBe(0);
  });

  it('runs only its kind of agents', () => {
    expect(agentsOf(row())).toEqual(['claude-code']);
    expect(agentsOf(row({ kind: 'server', serves: { agents: ['codex', 'otterflo'] } }))).toEqual(['codex']);
    expect(agentsOf(row({ kind: 'workspace', serves: { agents: ['otterflo', 'opencode'] } }))).toEqual(['otterflo', 'opencode']);
  });

  it("reads a server's sign-ins and a Mac's repo runs, never more", () => {
    expect(signedIn({ accounts: { 'claude-code': { email: 'alex@acme.example', plan: 'Max' } } }, 'claude-code')).toBe(true);
    expect(signedIn({ accounts: { 'claude-code': { email: null, plan: null, method: null } } }, 'claude-code')).toBe(false);
    expect(signedIn({}, 'codex')).toBe(false);
    expect(repoRunsOf({ repoRuns: ['ABC', 7] })).toEqual(['abc']);
  });

  it('gives each state its sentence', () => {
    expect(runnerPlace(row(), claude, { busy: false, off: null, now: NOW })).toMatchObject({ state: 'ready', where: `mac:${row().id}`, billing: { model: 'plan', compute: 'own' } });
    expect(runnerPlace(row(), claude, { busy: true, off: null, now: NOW }).state).toBe('busy');
    expect(runnerPlace(row({ serves: { state: 'sleeping', agents: ['claude-code'] } }), claude, { busy: false, off: null, now: NOW })).toMatchObject({ state: 'asleep' });
    expect(runnerPlace(row(), { ...claude, harness: 'codex', name: 'Codex' }, { busy: false, off: null, now: NOW })).toMatchObject({ state: 'unavailable' });
    expect(runnerPlace(row(), claude, { busy: false, off: "Acme doesn't allow runs on people's own Macs.", now: NOW })).toMatchObject({ state: 'off' });
    expect(runnerPlace(row({ last_seen_at: null }), claude, { busy: false, off: null, now: NOW })).toMatchObject({ state: 'unavailable', reason: "Alex's MacBook Pro hasn't connected yet." });
    const server = row({ kind: 'server', name: 'alex-server', serves: { agents: ['claude-code'] } });
    expect(runnerPlace(server, claude, { busy: false, off: null, now: NOW })).toMatchObject({
      state: 'signed_out',
      reason: "Claude Code on alex-server isn't signed in. Run `sudo otterflo-runner sign-in claude` there.",
    });
  });
});
