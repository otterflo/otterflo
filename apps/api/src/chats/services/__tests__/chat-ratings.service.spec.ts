import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { RATING_BY_RUN, RATING_HIDDEN, RATING_NOT_AGENT } from '../../lib/message-ratings.js';
import type { ChatMessage } from '../../entities/chat-message.entity.js';
import { ChatRatingsService } from '../chat-ratings.service.js';
import { ChatsService } from '../chats.service.js';

const CHAT = { id: '11111111-1111-4111-8111-111111111111', workspaceId: '22222222-2222-4222-8222-222222222222' };
const MESSAGE = '33333333-3333-4333-8333-333333333333';
const SAM: Actor = { userId: '44444444-4444-4444-8444-444444444444', name: 'Sam Taylor', email: 'sam@acme.example', image: null, apiKey: null, activeWorkspaceId: CHAT.workspaceId } as Actor;

describe('ChatRatingsService', () => {
  it("keeps one rating per person per message, replacing theirs, and reads only the reader's own", async () => {
    const query = vi.fn(async (_sql: string, _params: unknown[]) => [] as unknown[]);
    const ratings = new ChatRatingsService({ query } as never);

    await ratings.set(CHAT, SAM.userId, MESSAGE, 'down');
    expect(query.mock.calls[0]![0]).toContain('ON CONFLICT ("message_id", "user_id") DO UPDATE SET "value" = EXCLUDED."value"');
    expect(query.mock.calls[0]![1]).toEqual([MESSAGE, SAM.userId, CHAT.id, CHAT.workspaceId, 'down']);

    await ratings.clear(SAM.userId, MESSAGE);
    expect(query.mock.calls[1]).toEqual([`DELETE FROM "chat_message_ratings" WHERE "message_id" = $1 AND "user_id" = $2`, [MESSAGE, SAM.userId]]);

    // No messages: no query.
    expect(await ratings.mine(SAM.userId, [])).toEqual(new Map());
    expect(query).toHaveBeenCalledTimes(2);
    query.mockResolvedValueOnce([{ message_id: MESSAGE, value: 'up' }]);
    expect(await ratings.mine(SAM.userId, [MESSAGE])).toEqual(new Map([[MESSAGE, 'up']]));
    expect(query.mock.calls[2]![1]).toEqual([SAM.userId, [MESSAGE]]);
  });
});

/** ChatsService's rating rules, with the chat found, the message as given and shown as `shown` says. */
function chats(message: Partial<ChatMessage> | null, shown: { hidden?: true } = {}) {
  const ratings = { set: vi.fn(async () => undefined), clear: vi.fn(async () => undefined) };
  const service = Object.create(ChatsService.prototype) as ChatsService;
  Object.assign(service, {
    messages: { findOne: vi.fn(async () => (message ? { id: MESSAGE, chatId: CHAT.id, deliveryState: null, ...message } : null)) },
    ratings,
    find: vi.fn(async () => ({ chat: CHAT, access: 'view', role: 'member' })),
    shownTo: vi.fn(async (_userId: string, _workspaceId: string, rows: ChatMessage[]) => rows.map((row) => ({ ...row, ...shown }))),
  });
  return { service, ratings };
}

describe('rating an answer (ChatsService)', () => {
  it("rates an agent's answer for a reader with view access, and takes it back", async () => {
    const { service, ratings } = chats({ role: 'assistant' });
    expect(await service.rateMessage(SAM, CHAT.id, MESSAGE, 'up')).toEqual({ messageId: MESSAGE, rating: 'up' });
    expect(ratings.set).toHaveBeenCalledWith(CHAT, SAM.userId, MESSAGE, 'up');
    expect(await service.rateMessage(SAM, CHAT.id, MESSAGE, null)).toEqual({ messageId: MESSAGE, rating: null });
    expect(ratings.clear).toHaveBeenCalledWith(SAM.userId, MESSAGE);
  });

  it("refuses an agent run, a person's message and an answer hidden from the reader", async () => {
    await expect(chats({ role: 'assistant' }).service.rateMessage({ ...SAM, run: { id: 'r1' } } as unknown as Actor, CHAT.id, MESSAGE, 'up')).rejects.toThrow(RATING_BY_RUN);
    await expect(chats({ role: 'user' }).service.rateMessage(SAM, CHAT.id, MESSAGE, 'up')).rejects.toMatchObject({ message: RATING_NOT_AGENT, status: 400 });
    const hidden = chats({ role: 'assistant' }, { hidden: true });
    await expect(hidden.service.rateMessage(SAM, CHAT.id, MESSAGE, 'down')).rejects.toMatchObject({ message: RATING_HIDDEN, status: 403 });
    expect(hidden.ratings.set).not.toHaveBeenCalled();
    // Taking one back needs neither: a rating given before the answer was hidden can still go.
    await hidden.service.rateMessage(SAM, CHAT.id, MESSAGE, null);
    expect(hidden.ratings.clear).toHaveBeenCalled();
  });

  it('answers 404 for a message that is not in the chat, was taken back, or is not an id', async () => {
    await expect(chats(null).service.rateMessage(SAM, CHAT.id, MESSAGE, 'up')).rejects.toMatchObject({ status: 404 });
    await expect(chats({ role: 'user', deliveryState: 'removed' }).service.rateMessage(SAM, CHAT.id, MESSAGE, 'up')).rejects.toMatchObject({ status: 404 });
    await expect(chats({ role: 'assistant' }).service.rateMessage(SAM, CHAT.id, 'not-an-id', 'up')).rejects.toMatchObject({ status: 404 });
  });
});
