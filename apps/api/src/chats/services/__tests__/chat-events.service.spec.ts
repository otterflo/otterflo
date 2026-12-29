import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeEventsHub } from '../../../agent-files/services/me-events.hub.js';
import type { ChatReadersService } from '../../../sharing/services/chat-readers.service.js';
import { ChatEventsService } from '../chat-events.service.js';

const chat = { id: 'c1', workspaceId: 'ws1' };

describe('ChatEventsService', () => {
  /** Who is in each chat now. */
  let people: Record<string, string[]>;
  let told: Array<{ people: readonly string[]; data: unknown }>;
  let events: ChatEventsService;

  beforeEach(() => {
    vi.useFakeTimers();
    people = { c1: ['alex', 'sam'], alone: [] };
    told = [];
    const readers = {
      peopleOf: async (chatId: string) => {
        if (!people[chatId]) throw new Error('The database is away');
        return people[chatId];
      },
    } as unknown as ChatReadersService;
    const hub = {
      tell: async (type: string, to: readonly string[], data: unknown) => {
        expect(type).toBe('chat.messages.updated');
        // As the hub does: nothing goes out for nobody.
        if (to.length) told.push({ people: to, data });
      },
    } as unknown as MeEventsHub;
    events = new ChatEventsService(readers, hub);
  });
  afterEach(() => vi.useRealTimers());

  it('tells the people of a chat at once, and at most once a second, whoever is in it by then', async () => {
    events.messagesChanged(chat);
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toEqual([{ people: ['alex', 'sam'], data: { workspaceId: 'ws1', chatId: 'c1' } }]);
    events.messagesChanged(chat);
    events.messagesChanged(chat);
    people.c1 = ['alex', 'dana'];
    await vi.advanceTimersByTimeAsync(999);
    expect(told).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(told).toHaveLength(2);
    expect(told[1]!.people).toEqual(['alex', 'dana']);
  });

  it("tells nobody of a chat nobody else is in, and never fails the message it's about", async () => {
    events.messagesChanged({ id: 'alone', workspaceId: 'ws1' });
    expect(() => events.messagesChanged({ id: 'unreadable', workspaceId: 'ws1' })).not.toThrow();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(told).toEqual([]);
  });

  it('sends what waits before the server stops', async () => {
    events.messagesChanged(chat);
    events.messagesChanged(chat);
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toHaveLength(1);
    await events.onModuleDestroy();
    expect(told).toHaveLength(2);
  });
});
