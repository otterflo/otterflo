import { describe, expect, it } from 'vitest';
import { expiresAt, keepsSessions, machineOfKey, reportChanges, runnerOfKey, runnerReport, sessionFor, sessionKey } from '../session-types.js';

const WORKSPACE = '6f1c3d20-0000-4000-8000-0000000000aa';
const CHAT = '6f1c3d20-0000-4000-8000-0000000000cc';
const ALEX = '6f1c3d20-0000-4000-8000-000000000001';
const SAM = '6f1c3d20-0000-4000-8000-000000000002';
const DAY = 24 * 3_600_000;

describe('session keys', () => {
  it('is one per chat and person, and one per task and person', () => {
    expect(sessionKey({ kind: 'chat', workspaceId: WORKSPACE, chatId: CHAT, taskId: null, startedBy: ALEX })).toBe(`chat:${CHAT}:${ALEX}`);
    expect(sessionKey({ kind: 'task', workspaceId: WORKSPACE, chatId: null, taskId: 'MKT-12', startedBy: ALEX })).toBe(`task:${WORKSPACE}:MKT-12:${ALEX}`);
  });

  it("is the machine's own for a run on a person's cloud machine, apart from Otterflo cloud's", () => {
    const machineId = '6f1c3d20-0000-4000-8000-0000000000ee';
    const onMachine = sessionKey({ kind: 'chat', workspaceId: WORKSPACE, chatId: CHAT, taskId: null, startedBy: ALEX, machineId });
    expect(onMachine).toBe(`machine:${machineId}:chat:${CHAT}`);
    expect(onMachine).not.toBe(sessionKey({ kind: 'chat', workspaceId: WORKSPACE, chatId: CHAT, taskId: null, startedBy: ALEX }));
    expect(sessionKey({ kind: 'task', workspaceId: WORKSPACE, chatId: null, taskId: 'MKT-12', startedBy: ALEX, machineId })).toBe(`machine:${machineId}:task:MKT-12`);
    expect(sessionKey({ kind: 'task', workspaceId: WORKSPACE, chatId: null, taskId: null, startedBy: ALEX, machineId })).toBeNull();
    expect(machineOfKey(onMachine!)).toBe(machineId);
    expect(machineOfKey(`chat:${CHAT}:${ALEX}`)).toBeNull();
  });

  it("is the server's own for a run on a server, one per person there too", () => {
    const runnerId = '6f1c3d20-0000-4000-8000-0000000000dd';
    const onServer = sessionKey({ kind: 'chat', workspaceId: WORKSPACE, chatId: CHAT, taskId: null, startedBy: ALEX, runnerId });
    expect(onServer).toBe(`runner:${runnerId}:chat:${CHAT}:${ALEX}`);
    expect(sessionKey({ kind: 'chat', workspaceId: WORKSPACE, chatId: CHAT, taskId: null, startedBy: SAM, runnerId })).not.toBe(onServer);
    expect(sessionKey({ kind: 'task', workspaceId: WORKSPACE, chatId: null, taskId: 'MKT-12', startedBy: ALEX, runnerId })).toBe(`runner:${runnerId}:task:${WORKSPACE}:MKT-12:${ALEX}`);
    expect(sessionKey({ kind: 'task', workspaceId: WORKSPACE, chatId: null, taskId: null, startedBy: ALEX, runnerId })).toBeNull();
    expect(runnerOfKey(onServer!)).toBe(runnerId);
    expect(runnerOfKey(`runner:${runnerId.toUpperCase()}:task:${WORKSPACE}:MKT-12:${ALEX}`)).toBe(runnerId);
    expect(runnerOfKey(`chat:${CHAT}:${ALEX}`)).toBeNull();
    expect(runnerOfKey(`machine:${runnerId}:chat:${CHAT}`)).toBeNull();
    expect(machineOfKey(onServer!)).toBeNull();
  });

  it('keeps sessions only on a server or a team server that says so, never on a Mac or a removed one', () => {
    const runner = (kind: string | null, serves: unknown, personalUserId: string | null = null, revokedAt: Date | null = null) => ({ kind, personalUserId, serves, revokedAt });
    expect(keepsSessions(runner('server', { sessions: true }, ALEX))).toBe(true);
    expect(keepsSessions(runner('workspace', { sessions: true }))).toBe(true);
    expect(keepsSessions(runner(null, { sessions: true }))).toBe(true);
    expect(keepsSessions(runner('server', { sessions: false }, ALEX))).toBe(false);
    expect(keepsSessions(runner('server', { view: true }, ALEX))).toBe(false);
    expect(keepsSessions(runner('server', null, ALEX))).toBe(false);
    expect(keepsSessions(runner('server', { sessions: 'true' }, ALEX))).toBe(false);
    expect(keepsSessions(runner('mac', { sessions: true }, ALEX))).toBe(false);
    expect(keepsSessions(runner(null, { sessions: true }, ALEX))).toBe(false);
    expect(keepsSessions(runner('server', { sessions: true }, ALEX, new Date()))).toBe(false);
    expect(keepsSessions(null)).toBe(false);
  });

  it('never shares a session between two people', () => {
    const alex = sessionKey({ kind: 'chat', workspaceId: WORKSPACE, chatId: CHAT, taskId: null, startedBy: ALEX });
    const sam = sessionKey({ kind: 'chat', workspaceId: WORKSPACE, chatId: CHAT, taskId: null, startedBy: SAM });
    expect(alex).not.toBe(sam);
    const task = (startedBy: string) => sessionKey({ kind: 'task', workspaceId: WORKSPACE, chatId: null, taskId: 'MKT-12', startedBy });
    expect(task(ALEX)).not.toBe(task(SAM));
  });

  it('has none for a run without its chat or task', () => {
    expect(sessionKey({ kind: 'chat', workspaceId: WORKSPACE, chatId: null, taskId: null, startedBy: ALEX })).toBeNull();
    expect(sessionKey({ kind: 'task', workspaceId: WORKSPACE, chatId: null, taskId: null, startedBy: ALEX })).toBeNull();
  });
});

describe('which session a run gets', () => {
  const now = new Date('2026-11-27T12:00:00.000Z');
  const folder = { path: '/Marketing/Spring launch', rootId: '6f1c3d20-0000-4000-8000-0000000000f1' };
  const live = (overrides: Partial<{ folder: string | null; rootId: string | null; lastUsedAt: Date }> = {}) => ({
    folder: folder.path,
    rootId: folder.rootId,
    lastUsedAt: new Date(now.getTime() - 60_000),
    ...overrides,
  });

  it('makes one when there is none, and reuses a live one for the same folder', () => {
    expect(sessionFor(null, folder, now, DAY)).toBe('new');
    expect(sessionFor(live(), folder, now, DAY)).toBe('reuse');
    // A chat's session holds no folder.
    expect(sessionFor(live({ folder: null, rootId: null }), null, now, DAY)).toBe('reuse');
  });

  it('starts over when the folder moved or its share root changed', () => {
    expect(sessionFor(live(), { ...folder, path: '/Marketing/Fall launch' }, now, DAY)).toBe('folder_changed');
    expect(sessionFor(live(), { ...folder, rootId: '6f1c3d20-0000-4000-8000-0000000000f2' }, now, DAY)).toBe('folder_changed');
    expect(sessionFor(live({ folder: null, rootId: null }), folder, now, DAY)).toBe('folder_changed');
  });

  it('starts over after SESSION_TTL_HOURS without a run', () => {
    expect(sessionFor(live({ lastUsedAt: new Date(now.getTime() - DAY - 1) }), folder, now, DAY)).toBe('expired');
    expect(sessionFor(live({ lastUsedAt: new Date(now.getTime() - DAY) }), folder, now, DAY)).toBe('reuse');
  });

  it('expires a live session a TTL after its last use, and a gone one never', () => {
    const lastUsedAt = new Date('2026-11-27T12:00:00.000Z');
    expect(expiresAt({ lastUsedAt, endedAt: null }, DAY)).toEqual(new Date('2026-11-28T12:00:00.000Z'));
    expect(expiresAt({ lastUsedAt, endedAt: new Date() }, DAY)).toBeNull();
  });
});

describe("the runner's reports", () => {
  it('takes the four states, and for gone only the reasons a runner can give', () => {
    expect(runnerReport('paused', null)).toEqual({ state: 'paused', reason: null });
    expect(runnerReport('ready', 'expired')).toEqual({ state: 'ready', reason: null });
    expect(runnerReport('gone', 'expired')).toEqual({ state: 'gone', reason: 'expired' });
    expect(runnerReport('gone', undefined)).toEqual({ state: 'gone', reason: 'sandbox_lost' });
    // Start fresh, access and deletions are the API's to decide, never the runner's.
    expect(runnerReport('gone', 'start_fresh')).toEqual({ state: 'gone', reason: 'sandbox_lost' });
    expect(runnerReport('asleep', null)).toBeNull();
  });

  it('saves a report only when it changes the state or the sandbox, so stateSince stays when the state began', () => {
    const paused = { state: 'paused' as const, sandboxId: 'otterflo-sandbox-1a2b' };
    expect(reportChanges(paused, { state: 'paused' })).toBe(false);
    expect(reportChanges(paused, { state: 'paused', sandboxId: 'otterflo-sandbox-1a2b' })).toBe(false);
    expect(reportChanges(paused, { state: 'resuming' })).toBe(true);
    // The same state with another sandbox (the old one was gone) is a change.
    expect(reportChanges(paused, { state: 'paused', sandboxId: 'otterflo-sandbox-9z8y' })).toBe(true);
    expect(reportChanges({ state: 'ready', sandboxId: null }, { state: 'ready', sandboxId: null })).toBe(false);
  });
});
