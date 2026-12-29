import { describe, expect, it } from 'vitest';
import { approvalDetails, approvalTitle, deleteArtboardCard, deleteChatCard } from '../approval-text.js';

const WAVE = '\u{1F44B}'; // one emoji, two UTF-16 units
const LONE = WAVE.charAt(0); // half of it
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

  // contracts/design.md, "Agents: the design tools".
  it("names the artboard, its design and where it is on a whole artboard's card, whatever people called them", () => {
    const card = (artboard: string, design: string, folder = '/Marketing/Campaign') => deleteArtboardCard("Claude Code on Alex's Mac", { artboard, design, folder });
    expect(card('Story', 'Social posts')).toEqual({
      title: 'Delete the artboard “Story” from “Social posts”',
      details: "Claude Code on Alex's Mac wants to delete the whole artboard “Story”, with everything on it, from the design “Social posts” in /Marketing/Campaign.",
    });
    // A short name leaves its room to a long one; two long ones share it. Both names always show.
    expect(card('Story', 'Holiday drop, social posts and one-pager').title).toBe('Delete the artboard “Story” from “Holiday drop, social posts and one-pager”');
    const long = card('Story for Instagram, second try, with the new photo', 'Holiday drop, social posts and one-pager');
    expect(long.title).toBe('Delete the artboard “Story for Instagram, sec…” from “Holiday drop, social pos…”');
    expect(Array.from(long.title)).toHaveLength(80);
    // Nothing in a name ends its quote, starts a line or turns the sentence around.
    expect(card('Draft” from “Old\nposts', 'Launch\u202E stsop').title).toBe('Delete the artboard “Draft" from "Old posts” from “Launch stsop”');
    expect(card(' \u200F ', 'Social posts').title).toBe('Delete the artboard “Artboard” from “Social posts”');
    expect(card('Story', 'Social posts', '/Marketing/\u202EnoitidE\nSpring').details).toMatch(/ in \/Marketing\/noitidE Spring\.$/);
    const wide = card(WAVE.repeat(300), `${WAVE.repeat(300)}${LONE}`, `/Marketing/${WAVE.repeat(300)}`);
    for (const text of [wide.title, wide.details]) expect(storable(text)).toBe(true);
    expect(Array.from(wide.title).length).toBeLessThanOrEqual(80);
    expect(Array.from(wide.details)).toHaveLength(240);
    expect(wide.details).toContain('from the design “');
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
