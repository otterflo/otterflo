import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { RedisService } from '../../../redis/services/redis.service.js';
import { eventSeqKey, ME_EVENTS_CHANNEL } from '../../lib/notify.js';
import { type MeEvent, MeEventsHub } from '../me-events.hub.js';

const ALEX = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';

/** One Redis in memory: counters, and pub/sub to every subscriber made with duplicate(). */
function fakeRedis() {
  const counters = new Map<string, number>();
  const subscribers: EventEmitter[] = [];
  const client = {
    pipeline() {
      const ops: Array<() => unknown> = [];
      const pipe = {
        incr(key: string) {
          ops.push(() => {
            counters.set(key, (counters.get(key) ?? 0) + 1);
            return counters.get(key);
          });
          return pipe;
        },
        expire() {
          ops.push(() => 1);
          return pipe;
        },
        async exec() {
          return ops.map((op) => [null, op()]);
        },
      };
      return pipe;
    },
    async get(key: string) {
      return counters.has(key) ? String(counters.get(key)) : null;
    },
    async publish(channel: string, message: string) {
      for (const subscriber of subscribers) subscriber.emit('message', channel, message);
      return subscribers.length;
    },
    duplicate() {
      const subscriber = Object.assign(new EventEmitter(), { subscribe: async () => 1, disconnect: () => undefined });
      subscribers.push(subscriber);
      return subscriber;
    },
  };
  return { redis: { client } as unknown as RedisService, counters };
}

describe('MeEventsHub', () => {
  it("numbers each event in its person's own sequence and hands it to that person's streams on every instance", async () => {
    const { redis, counters } = fakeRedis();
    const one = new MeEventsHub(redis);
    const two = new MeEventsHub(redis);
    await one.onApplicationBootstrap();
    await two.onApplicationBootstrap();
    const alexOnTwo: MeEvent[] = [];
    const samOnOne: MeEvent[] = [];
    const stop = two.subscribe(ALEX.toUpperCase(), (event) => alexOnTwo.push(event));
    one.subscribe(SAM, (event) => samOnOne.push(event));
    expect(two.streamsOf(ALEX)).toBe(1);

    await one.publish('agent-files', [
      { userId: ALEX, data: { workspaceId: 'ws1', generation: 3, reasons: ['tool_rules'] } },
      { userId: SAM, data: { workspaceId: 'ws1', generation: 8, reasons: ['tool_rules'] } },
    ]);
    await one.publish('approval', [{ userId: ALEX, data: { workspaceId: 'ws1', approvalId: 'a1' } }]);
    expect(alexOnTwo).toEqual([
      { id: 1, type: 'agent-files', data: { workspaceId: 'ws1', generation: 3, reasons: ['tool_rules'] } },
      { id: 2, type: 'approval', data: { workspaceId: 'ws1', approvalId: 'a1' } },
    ]);
    expect(samOnOne).toEqual([{ id: 1, type: 'agent-files', data: { workspaceId: 'ws1', generation: 8, reasons: ['tool_rules'] } }]);
    expect(counters.get(eventSeqKey(ALEX))).toBe(2);
    expect(await two.lastId(ALEX)).toBe(2);
    expect(await two.lastId('99999999-9999-4999-8999-999999999999')).toBe(0);

    stop();
    expect(two.streamsOf(ALEX)).toBe(0);
    await one.publish('agent-connections', [{ userId: ALEX, data: { workspaceId: 'ws1' } }]);
    expect(alexOnTwo).toHaveLength(2);
  });

  it('ends the streams still open when the server stops, and forgets the ones that ended', async () => {
    const { redis } = fakeRedis();
    const hub = new MeEventsHub(redis);
    await hub.onApplicationBootstrap();
    const ended: string[] = [];
    hub.subscribe(ALEX, () => undefined, () => ended.push('alex'));
    const stop = hub.subscribe(SAM, () => undefined, () => ended.push('sam'));
    stop();
    hub.beforeApplicationShutdown();
    expect(ended).toEqual(['alex']);
  });

  it("ignores what isn't one of its messages, and sends nothing for nobody", async () => {
    const { redis } = fakeRedis();
    const hub = new MeEventsHub(redis);
    await hub.onApplicationBootstrap();
    const seen: MeEvent[] = [];
    hub.subscribe(ALEX, (event) => seen.push(event));
    await redis.client.publish(ME_EVENTS_CHANNEL, 'not json');
    await redis.client.publish(ME_EVENTS_CHANNEL, JSON.stringify({ type: 'agent-files' }));
    await hub.publish('agent-files', []);
    expect(seen).toEqual([]);
  });
});
