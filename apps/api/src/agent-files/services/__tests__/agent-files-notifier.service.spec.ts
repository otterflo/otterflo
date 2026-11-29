import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import type { RedisService } from '../../../redis/services/redis.service.js';
import { generationKey, RAISE_GENERATION } from '../../lib/notify.js';
import { AgentFilesNotifier } from '../agent-files-notifier.service.js';
import type { MeEventsHub } from '../me-events.hub.js';

const WS = '5e1d2c3b-4a59-4687-9a0b-1c2d3e4f5a6b';
const ALEX = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';
const DANA = '33333333-3333-4333-8333-333333333333';
const GENERAL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MARKETING = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MARKETING_ROOT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

/** Alex owns the workspace; Sam is in Marketing; Dana is a member of General only. */
const MEMBERS = [
  { user_id: ALEX, role: 'owner', team: [] as string[] },
  { user_id: SAM, role: 'member', team: [MARKETING] },
  { user_id: DANA, role: 'member', team: [] as string[] },
];
const TEAMS = [
  { id: GENERAL, root_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', is_general: true },
  { id: MARKETING, root_id: MARKETING_ROOT, is_general: false },
];

function setup(options: { failRedis?: boolean } = {}) {
  const store = new Map<string, number>();
  const evalScript = (script: string, key: string, now: string) => {
    const current = store.get(key);
    if (script === RAISE_GENERATION) {
      const next = Math.max((current ?? 0) + 1, Number(now));
      store.set(key, next);
      return next;
    }
    if (current === undefined) store.set(key, Number(now));
    return store.get(key)!;
  };
  const client = {
    pipeline() {
      const ops: Array<() => number> = [];
      const pipe = {
        eval(script: string, _n: number, key: string, now: string) {
          ops.push(() => evalScript(script, key, now));
          return pipe;
        },
        async exec() {
          if (options.failRedis) throw new Error('Redis is down');
          return ops.map((op) => [null, op()]);
        },
      };
      return pipe;
    },
    async eval(script: string, _n: number, key: string, now: string) {
      return evalScript(script, key, now);
    },
  };
  const db = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM "teams"')) {
        const [, ids, roots] = params as [string, string[], string[]];
        return TEAMS.filter((team) => ids.includes(team.id) || roots.includes(team.root_id));
      }
      if (sql.includes('"in_team"')) {
        const teams = params[1] as string[];
        return MEMBERS.map((member) => ({ user_id: member.user_id, role: member.role, in_team: member.team.some((team) => teams.includes(team)) }));
      }
      if (sql.includes('FROM "workspace_members" WHERE "workspace_id"')) return MEMBERS.map(({ user_id }) => ({ user_id }));
      throw new Error(`Unexpected query: ${sql}`);
    },
  } as unknown as DataSource;
  const published: Array<{ type: string; deliveries: Array<{ userId: string; data: Record<string, unknown> }> }> = [];
  const hub = { publish: async (type: string, deliveries: Array<{ userId: string; data: Record<string, unknown> }>) => void published.push({ type, deliveries }) } as unknown as MeEventsHub;
  const notifier = new AgentFilesNotifier(db, { client } as unknown as RedisService, hub);
  return { notifier, store, published };
}

const people = (published: ReturnType<typeof setup>['published'], i = 0) => published[i]!.deliveries.map((delivery) => delivery.userId).sort();

describe('AgentFilesNotifier', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("raises the touched people's generations at once, and sends one event per burst once it is quiet for 2 seconds", async () => {
    const { notifier, store, published } = setup();
    await notifier.touch(WS, [SAM], 'tool_rules');
    const first = store.get(generationKey(WS, SAM))!;
    expect(first).toBe(Date.parse('2026-11-28T10:00:00Z'));
    await vi.advanceTimersByTimeAsync(1_000);
    await notifier.touch(WS, [SAM], 'tool_rules');
    await notifier.touch(WS, { teams: [MARKETING] }, 'team_changed');
    expect(store.get(generationKey(WS, SAM))).toBeGreaterThan(first);
    await vi.advanceTimersByTimeAsync(1_900);
    expect(published).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(published).toHaveLength(1);
    expect(published[0]!.type).toBe('agent-files');
    const sam = published[0]!.deliveries.find((delivery) => delivery.userId === SAM)!;
    expect(sam.data).toEqual({ workspaceId: WS, generation: store.get(generationKey(WS, SAM)), reasons: ['team_changed', 'tool_rules'] });
    // A team: its members and the owners and admins, who open every folder.
    expect(people(published)).toEqual([ALEX, SAM].sort());
  });

  it('sends at most 10 seconds after the first change of a burst that never goes quiet', async () => {
    const { notifier, published } = setup();
    for (let i = 0; i < 12; i++) {
      await notifier.touch(WS, [DANA], 'source_rules');
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(published.length).toBe(1);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(published.length).toBe(2);
  });

  it('reaches everyone for General, for "everyone", and for a team folder by its root', async () => {
    const { notifier, published } = setup();
    await notifier.touch(WS, { teams: [GENERAL] }, 'team_changed');
    await vi.advanceTimersByTimeAsync(2_100);
    await notifier.touch(WS, 'everyone', 'agent_settings');
    await vi.advanceTimersByTimeAsync(2_100);
    await notifier.touch(WS, { roots: [MARKETING_ROOT], people: [DANA] }, 'team_instructions');
    await vi.advanceTimersByTimeAsync(2_100);
    expect(people(published, 0)).toEqual([ALEX, SAM, DANA].sort());
    expect(people(published, 1)).toEqual([ALEX, SAM, DANA].sort());
    expect(people(published, 2)).toEqual([ALEX, SAM, DANA].sort());
  });

  it("marks a team folder's people when its top AGENTS.md changes, from storage's change events", async () => {
    const { notifier, published } = setup();
    const event = (path: string) => ['1-0', ['event', JSON.stringify({ seq: 1, workspaceId: WS, rootId: MARKETING_ROOT, fromRootId: null, nodeKind: 'file', path })]] as [string, string[]];
    await notifier.teamNotesChanged([event('/Marketing/plan.md')]);
    await vi.advanceTimersByTimeAsync(2_100);
    expect(published).toEqual([]);
    await notifier.teamNotesChanged([event('/Marketing/AGENTS.md'), ['2-0', ['other', 'x']]]);
    await vi.advanceTimersByTimeAsync(2_100);
    expect(people(published)).toEqual([ALEX, SAM].sort());
    expect(published[0]!.deliveries[0]!.data.reasons).toEqual(['team_instructions']);
  });

  it('never fails the change that touched it, and ignores ids that are not ids', async () => {
    const broken = setup({ failRedis: true });
    await expect(broken.notifier.touch(WS, [SAM], 'tool_rules')).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_100);
    expect(broken.published).toEqual([]);
    const { notifier, published } = setup();
    await notifier.touch('not-a-workspace', [SAM], 'tool_rules');
    await notifier.touch(WS, ['nobody'], 'tool_rules');
    await vi.advanceTimersByTimeAsync(2_100);
    expect(published).toEqual([]);
  });

  it('touches only after the work succeeded', async () => {
    const { notifier, published } = setup();
    await expect(notifier.after(Promise.reject(new Error('refused')), WS, [SAM], 'member_role')).rejects.toThrow('refused');
    expect(await notifier.after(Promise.resolve('done'), WS, [SAM], 'member_role')).toBe('done');
    await vi.advanceTimersByTimeAsync(2_100);
    expect(people(published)).toEqual([SAM]);
  });

  it('starts a generation at the time it is first read, and keeps it', async () => {
    const { notifier } = setup();
    const first = await notifier.generation(WS, ALEX);
    vi.setSystemTime(new Date('2026-11-28T11:00:00Z'));
    expect(await notifier.generation(WS, ALEX)).toBe(first);
  });
});
