import { describe, expect, it, vi } from 'vitest';
import { MESSAGES_PAGE } from '../../dto/chats.dto.js';
import { lastMessages, LOOKED_AT, ROW_TEXT_CHARS, rowText } from '../last-message.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('rowText', () => {
  it('keeps short words as they were typed', () => {
    expect(rowText('Could they move up too?')).toBe('Could they move up too?');
    expect(rowText('**Ship it** <b>now</b> & tell "Sam"')).toBe('**Ship it** <b>now</b> & tell "Sam"');
  });

  it('puts them on one line, without control characters or marks that turn text around', () => {
    expect(rowText('  Two things:\r\n\r\n1. The totals\n\t2. The date\u2028Thanks  ')).toBe('Two things: 1. The totals 2. The date Thanks');
    expect(rowText('Pay\u0000 the\u001b[31m bill\u0007')).toBe('Pay the [31m bill');
    expect(rowText('Open \u202egnp.exe\u202c and \u2066this\u2069')).toBe('Open gnp.exe and this');
  });

  it(`cuts them at ${ROW_TEXT_CHARS} characters, never through one`, () => {
    const full = 'a'.repeat(ROW_TEXT_CHARS);
    expect(rowText(full)).toBe(full);
    expect(rowText(`${full}b`)).toBe(`${'a'.repeat(ROW_TEXT_CHARS - 1)}…`);
    const waves = rowText('🌊'.repeat(ROW_TEXT_CHARS + 1))!;
    expect([...waves]).toHaveLength(ROW_TEXT_CHARS);
    expect(waves).toBe(`${'🌊'.repeat(ROW_TEXT_CHARS - 1)}…`);
  });

  it('says nothing when there is nothing to read', () => {
    for (const content of ['', ' \n\t ', '\u202e\u202c', '\u0000']) expect(rowText(content)).toBeNull();
    // A zero-width space, a word joiner, a filler and a soft hyphen show as an empty row.
    for (const content of ['\u200b \u200b', '\u2060\ufeff', '\u3164', '\u00ad']) expect(rowText(content)).toBeNull();
    // With something to see they stay: an emoji of several people is joined by one.
    for (const content of ['👨\u200d👩\u200d👧', '👍\ufe0f', '.', '?']) expect(rowText(content)).toBe(content);
  });
});

describe('lastMessages', () => {
  const at = new Date('2026-12-26T10:00:00.000Z');

  it("asks once for all of them, and answers each chat's by its id", async () => {
    const query = vi.fn(async (_sql: string, _params: unknown[]) => [
      { chat_id: id(1), author_user_id: id(11), author_name: 'Riley Moore', text: 'Could they\nmove up too?', created_at: at, unsure: false },
      { chat_id: id(3), author_user_id: null, author_name: 'Casey Reed', text: 'Thanks', created_at: at.toISOString(), unsure: false },
    ]);
    expect(await lastMessages(query, [id(1), id(2), id(3)])).toEqual(
      new Map([
        [id(1), { authorId: id(11), authorName: 'Riley Moore', text: 'Could they move up too?', at }],
        // Someone whose account is gone.
        [id(3), { authorId: null, authorName: 'Casey Reed', text: 'Thanks', at }],
      ]),
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]![1][0]).toEqual([id(1), id(2), id(3)]);
    // Of each, the messages its thread opens with, however many an agent has written since.
    expect(query.mock.calls[0]![0]).toContain(`LIMIT ${LOOKED_AT}`);
    expect(LOOKED_AT).toBe(MESSAGES_PAGE);
  });

  it('looks once more, for all the chats whose newest text may be one Otterflo wrote', async () => {
    const row = (chatId: string, text: string, unsure = false) => ({ chat_id: chatId, author_user_id: id(11), author_name: 'Riley Moore', text, created_at: at, unsure });
    const query = vi
      .fn(async (_sql: string, _params: unknown[]): Promise<unknown> => [])
      .mockResolvedValueOnce([row(id(1), 'Publish (on orbit-post)', true), row(id(2), 'Thanks'), row(id(3), 'Ship it (on Friday)', true), row(id(4), 'Not yet (on acme/api#7)', true)])
      .mockResolvedValueOnce([row(id(1), 'Get the post out'), row(id(3), 'Ship it (on Friday)', true)]);
    const found = await lastMessages(query, [id(1), id(2), id(3), id(4)]);
    expect([...found].map(([chatId, message]) => [chatId, message.text]).sort()).toEqual([[id(1), 'Get the post out'], [id(2), 'Thanks'], [id(3), 'Ship it (on Friday)']]);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]![1][0]).toEqual([id(1), id(3), id(4)]);
  });

  it('leaves out a message with nothing to read, and asks nothing for no chats', async () => {
    const query = vi.fn(async (_sql: string, _params: unknown[]) => [{ chat_id: id(1), author_user_id: id(11), author_name: 'Riley Moore', text: '\u202e', created_at: at, unsure: false }]);
    expect(await lastMessages(query, [id(1)])).toEqual(new Map());
    query.mockClear();
    expect(await lastMessages(query, [])).toEqual(new Map());
    expect(query).not.toHaveBeenCalled();
  });
});
