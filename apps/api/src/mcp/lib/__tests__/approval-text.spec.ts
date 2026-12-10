import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { approvalDetails, approvalTitle, deleteChatCard, MAX_INPUT_BYTES, redactInput } from '../approval-text.js';

const WAVE = '\u{1F44B}'; // one emoji, two UTF-16 units
const LONE = WAVE.charAt(0); // half of it
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
/** Text Postgres stores: no NUL, no half emoji. */
const storable = (text: string) => !text.includes('\u0000') && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);

describe('approval titles and details', () => {
  it('says what the agent wants in plain words', () => {
    expect(approvalTitle('write_file', { path: '/Marketing/Spring launch/plan.md' })).toBe('Save plan.md');
    expect(approvalDetails('OpenCode', 'write_file', { path: '/Marketing/plan.md' })).toBe('OpenCode wants to save /Marketing/plan.md.');
    expect(approvalTitle('restore_version', { path: '/General/a.md', version: 2 })).toBe('Restore a.md to version 2');
    expect(approvalDetails('OpenCode', 'create_task', { title: 'Ship it' })).toBe('OpenCode wants to create the task "Ship it".');
    expect(approvalTitle('send_invoice', {})).toBe('Send invoice');
    // generate_image names where the image goes, the design too.
    expect(approvalDetails('Otterflo', 'generate_image', { prompt: 'A cover', saveTo: '/Sales/cover.png', designId: '/Sales/Decks/Pitch' })).toBe(
      'Otterflo wants to make an image (it costs a few cents) and save it as /Sales/cover.png and add it to the design /Sales/Decks/Pitch: "A cover".',
    );
    expect(approvalDetails('Otterflo', 'generate_image', { prompt: 'A cover' })).toBe('Otterflo wants to make an image (it costs a few cents): "A cover".');
    expect(approvalDetails('Codex', 'send_invoice', {})).toBe('Codex wants to use Send invoice.');
    // The chat tools (contracts/product-api.md, "Pin, archive and delete"): deleting says it is for everyone.
    expect(approvalTitle('delete_chat', { chatId: 'x' })).toBe('Delete a chat');
    expect(approvalDetails('Claude Code', 'delete_chat', { chatId: 'x' })).toBe("Claude Code wants to delete a chat for everyone it's shared with. It can't be undone.");
    // With the chat in hand, the card names it and who else loses it.
    expect(deleteChatCard('Claude Code', { title: 'Q3 plan', readable: true, creatorName: 'Alex Morgan', memberCount: 3 })).toEqual({
      title: 'Delete “Q3 plan”, shared with 3 people',
      details: "Claude Code wants to delete “Q3 plan” for everyone: it's shared with 3 people. It can't be undone.",
    });
    expect(deleteChatCard('Codex', { title: null, readable: true, creatorName: 'Alex Morgan', memberCount: 0 })).toEqual({
      title: 'Delete “New chat”',
      details: "Codex wants to delete “New chat”. It isn't shared with anyone. It can't be undone.",
    });
    // An owner or admin it isn't shared with: its title stays hidden.
    expect(deleteChatCard('Codex', { title: 'Secret plan', readable: false, creatorName: 'Sam Taylor', memberCount: 1 })).toEqual({
      title: "Delete a chat by Sam Taylor you can't open, shared with 1 person",
      details: "Codex wants to delete a chat by Sam Taylor you can't open for everyone: it's shared with 1 person. It can't be undone.",
    });
    expect(deleteChatCard('Codex', { title: 'x'.repeat(300), readable: true, creatorName: 'A', memberCount: 0 }).title.length).toBeLessThanOrEqual(80);
    expect([approvalTitle('update_chat', { archived: true }), approvalTitle('update_chat', { pinned: true }), approvalTitle('update_chat', { pinned: false })]).toEqual([
      'Archive a chat',
      'Pin a chat',
      'Change a chat in your lists',
    ]);
  });

  it('keeps them storable and short, whatever the agent sends', () => {
    const title = approvalTitle('create_task', { title: `${'a'.repeat(70)}${WAVE.repeat(20)}\u0000` });
    expect(storable(title)).toBe(true);
    expect(Array.from(title)).toHaveLength(80);
    expect(title.endsWith('…')).toBe(true);
    expect(approvalTitle('write_file', { path: `/General/x\u0000y${LONE}.md` })).toBe('Save xy�.md');

    const details = approvalDetails('OpenCode', 'write_file', { path: `/General/${WAVE.repeat(400)}.md` });
    expect(storable(details)).toBe(true);
    expect(Array.from(details)).toHaveLength(240);
    // Under the run event's 500, so nothing slices it again.
    expect(details.length).toBeLessThan(500);
  });
});

describe('approval input', () => {
  it('removes secrets and keeps the rest whole', () => {
    const input = redactInput({ path: '/a.md', apiKey: 'sk-1', nested: { password: 'p', ok: 1 }, content: 'x'.repeat(3000), list: Array.from({ length: 60 }, (_, i) => i) });
    expect(input).toEqual({
      path: '/a.md',
      apiKey: '[removed]',
      nested: { password: '[removed]', ok: 1 },
      content: 'x'.repeat(3000),
      list: Array.from({ length: 60 }, (_, i) => i),
    });
    expect(redactInput('just text')).toEqual({ value: 'just text' });
    expect(redactInput(undefined)).toEqual({});
  });

  it('keeps up to 64 KiB, and says when it cut something', () => {
    const content = 'line of text\n'.repeat(20_000);
    const input = redactInput({ path: '/General/big.md', content });
    expect(bytes(input)).toBeLessThanOrEqual(MAX_INPUT_BYTES);
    expect(input.path).toBe('/General/big.md');
    expect(input.inputTruncated).toBe(true);
    const kept = String(input.content);
    expect(kept.endsWith('…')).toBe(true);
    expect(content.startsWith(kept.slice(0, -1))).toBe(true);
    // As much as fits, not a fixed share.
    expect(bytes(input)).toBeGreaterThan(MAX_INPUT_BYTES - 1024);

    // Just under the limit: kept whole, no flag.
    const fitting = redactInput({ content: 'y'.repeat(MAX_INPUT_BYTES - 100) });
    expect(fitting).toEqual({ content: 'y'.repeat(MAX_INPUT_BYTES - 100) });
  });

  it('never cuts an emoji in half, and drops NUL, in values and keys', () => {
    const input = redactInput({ [`k\u0000ey`]: `a\u0000b${LONE}`, content: WAVE.repeat(50_000) });
    expect(input.key).toBe('ab�');
    expect(storable(JSON.stringify(input))).toBe(true);
    expect(bytes(input)).toBeLessThanOrEqual(MAX_INPUT_BYTES);
    expect(input.inputTruncated).toBe(true);
  });

  it('flags inputs it had to cut by shape, and gives up on ones that never fit', () => {
    const long = redactInput({ items: Array.from({ length: 600 }, (_, i) => i) });
    expect((long.items as unknown[]).length).toBe(500);
    expect(long.inputTruncated).toBe(true);

    const wide = Array.from({ length: 500 }, () => Object.fromEntries(Array.from({ length: 200 }, (_, k) => [`key${k}`, k])));
    expect(redactInput({ rows: wide })).toEqual({ note: 'The input was too large to show.', inputTruncated: true });
  });
});

describe('a file sent as base64 on a card', () => {
  it('shows binary bytes by their name, size, type and a short hash, never the bytes, so the card is never cut', async () => {
    const { redactInput } = await import('../approval-text.js');
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(3 * 1024 * 1024, 1)]);
    const hash = createHash('sha256').update(png).digest('hex').slice(0, 12);
    const input = redactInput({ path: '/General/reports/chart.png', contentBase64: png.toString('base64'), baseVersion: 2 });
    expect(input).toEqual({ path: '/General/reports/chart.png', contentBase64: `[a binary file: chart.png, 3.0 MB, image/png, sha256 ${hash}]`, baseVersion: 2 });
    expect(input.inputTruncated).toBeUndefined();
  });

  it('shows text sent as base64 as text, cut as text is, so a card for more than it shows is never allowed unseen', async () => {
    const { redactInput } = await import('../approval-text.js');
    // What a person must read before they allow it: the text, as if it came as content.
    const notes = '# Launch notes\n\nShip on Friday.\n';
    expect(redactInput({ path: '/Marketing/notes.md', contentBase64: Buffer.from(notes).toString('base64') })).toEqual({ path: '/Marketing/notes.md', content: notes });
    // Too long to show whole: cut, and marked so the card offers no Allow.
    const long = 'Plan line.\n'.repeat(20_000);
    const cut = redactInput({ path: '/Marketing/plan.md', contentBase64: Buffer.from(long).toString('base64') });
    expect(cut.inputTruncated).toBe(true);
    expect(typeof cut.content).toBe('string');
    expect((cut.content as string).length).toBeLessThan(long.length);
    expect(cut.contentBase64).toBeUndefined();
  });
});
