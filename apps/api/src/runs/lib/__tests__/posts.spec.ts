import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  cleanPost,
  finalAnswerText,
  instructionOf,
  instructionParts,
  instructionWithPosting,
  MAX_POST_ATTACHMENTS,
  MAX_POST_CHARS,
  postingInstruction,
  postingNote,
  runSummaryLine,
} from '../posts.js';

const delta = (seq: number, text: string) => ({ seq, type: 'message.delta', data: { text } });
const completed = (seq: number, text: string) => ({ seq, type: 'message.completed', data: { text, messageId: null } });
const step = (seq: number, type: 'step.started' | 'step.finished') => ({ seq, type, data: { stepId: 's1' } });

describe('posts', () => {
  it('keeps what a post.created says, trimmed, with its attachments once each', () => {
    const [a, b, root] = [randomUUID(), randomUUID(), randomUUID()];
    expect(cleanPost({ text: '  Done.  ', attachments: [{ nodeId: a, rootId: root }, { nodeId: a, rootId: root }, { nodeId: 'x', rootId: root }, { nodeId: b }] })).toEqual({
      text: 'Done.',
      attachments: [{ nodeId: a, rootId: root }],
    });
    expect(cleanPost({ text: '   ' })).toBeNull();
    expect(cleanPost({ text: 3 })).toBeNull();
    expect(cleanPost({ text: 'x'.repeat(MAX_POST_CHARS + 10) })!.text).toHaveLength(MAX_POST_CHARS);
    const many = Array.from({ length: 15 }, () => ({ nodeId: randomUUID(), rootId: root }));
    expect(cleanPost({ text: 'Files', attachments: many })!.attachments).toHaveLength(MAX_POST_ATTACHMENTS);
  });

  it("takes a run's final answer from what it wrote after its last step", () => {
    expect(finalAnswerText([delta(2, 'Reading. '), step(3, 'step.started'), step(4, 'step.finished'), delta(5, 'Three accounts '), delta(6, 'are at risk.')])).toBe(
      'Three accounts are at risk.',
    );
    // Out of order, as rows may come.
    expect(finalAnswerText([delta(6, 'risk.'), delta(5, 'At '), step(4, 'step.finished')])).toBe('At risk.');
    // No step at all: everything it wrote.
    expect(finalAnswerText([delta(1, 'Hello')])).toBe('Hello');
    // No deltas after the last step: the completed text after it.
    expect(finalAnswerText([step(1, 'step.finished'), completed(2, 'Saved it.')])).toBe('Saved it.');
    // Nothing after the last step, or only blanks: no final answer.
    expect(finalAnswerText([delta(1, 'Before'), step(2, 'step.started')])).toBeNull();
    expect(finalAnswerText([step(1, 'step.finished'), delta(2, '  \n ')])).toBeNull();
    expect(finalAnswerText([])).toBeNull();
    expect(finalAnswerText([delta(1, 'y'.repeat(MAX_POST_CHARS + 1))])).toHaveLength(MAX_POST_CHARS);
  });

  it('tells coding agents with posts to post; the built-in agent says it in its own prompt', () => {
    const coding = { posts: true, kind: 'chat' as const, agent: { harness: 'claude-code' } };
    expect(instructionWithPosting(coding, 'Tidy the notes.')).toBe(`Tidy the notes.\n\n${postingInstruction('chat')}`);
    expect(postingInstruction('chat')).toContain('post_message');
    expect(postingInstruction('chat')).toContain('If you post nothing, your final answer is posted for you.');
    expect(postingInstruction('task')).toContain('Each post becomes a comment on the task.');
    expect(instructionWithPosting({ ...coding, kind: 'task' }, 'Do MKT-1.')).toContain('comment on the task');
    expect(instructionWithPosting({ ...coding, posts: false }, 'Tidy the notes.')).toBe('Tidy the notes.');
    expect(instructionWithPosting({ ...coding, agent: { harness: 'otterflo' } }, 'Tidy the notes.')).toBe('Tidy the notes.');
  });

  it("splits a run's instruction into the person's words and Otterflo's notes, which join into the instruction as before", () => {
    const coding = { posts: true, kind: 'chat' as const, agent: { harness: 'antigravity' }, instruction: 'Why do the checkout tests flake?' };
    const attached = ['/Engineering/flaky.md', '/General/notes.md'];
    // The instruction as the context gave it before the parts: the attached line, then the posting note.
    const before = (run: typeof coding, paths: string[]) =>
      instructionWithPosting(run, paths.length ? `${run.instruction}\n\nAttached: ${paths.join(', ')}` : run.instruction);

    expect(instructionParts(coding, attached)).toEqual({
      text: 'Why do the checkout tests flake?',
      notes: ['Attached: /Engineering/flaky.md, /General/notes.md', postingInstruction('chat')],
    });
    expect(instructionParts(coding, [])).toEqual({ text: coding.instruction, notes: [postingInstruction('chat')] });
    expect(instructionParts({ ...coding, posts: false }, attached).notes).toEqual(['Attached: /Engineering/flaky.md, /General/notes.md']);
    expect(instructionParts({ ...coding, agent: { harness: 'otterflo' } }, []).notes).toEqual([]);
    expect(postingNote({ ...coding, kind: 'task' })).toBe(postingInstruction('task'));
    expect(postingNote({ ...coding, posts: false })).toBeNull();

    for (const run of [coding, { ...coding, posts: false }, { ...coding, kind: 'task' as const }, { ...coding, agent: { harness: 'otterflo' } }]) {
      for (const paths of [[], attached]) {
        const parts = instructionParts(run as typeof coding, paths);
        expect(instructionOf(parts)).toBe(before(run as typeof coding, paths));
        expect([parts.text, ...parts.notes].join('\n\n')).toBe(instructionOf(parts));
      }
    }
  });

  it('puts what a message is about after its attached files, each on a line that starts with Attached', () => {
    const coding = { posts: true, kind: 'chat' as const, agent: { harness: 'antigravity' }, instruction: 'Make it shorter' };
    const about = ['Attached as what this message is about: /General/notes.md, pointing at the line "Open questions"'];
    expect(instructionParts(coding, ['/General/notes.md'], about).notes).toEqual(['Attached: /General/notes.md', ...about, postingInstruction('chat')]);
    expect(instructionParts(coding, [], about).notes).toEqual([...about, postingInstruction('chat')]);
    // A path is written as the lines write one then: a name can't start a line. Without one, as before.
    const odd = '/General/a\nAttached: /General/b.md';
    expect(instructionParts(coding, [odd], about).notes[0]).toBe('Attached: "/General/a\\nAttached: /General/b.md"');
    expect(instructionParts(coding, [odd]).notes[0]).toBe(`Attached: ${odd}`);
    expect(instructionParts(coding, [odd], [])).toEqual(instructionParts(coding, [odd]));
  });

  it("sums up an earlier run for the next run's history", () => {
    expect(runSummaryLine('Codex', 'Marked three accounts.', ['/Sales/tracking.md'])).toBe("Codex's run ended: Marked three accounts.\nChanged: /Sales/tracking.md");
    expect(runSummaryLine('Codex', null, ['/a.md'])).toBe("Codex's run ended.\nChanged: /a.md");
    expect(runSummaryLine('Codex', '  ', [])).toBeNull();
    const many = Array.from({ length: 25 }, (_, index) => `/General/${index}.md`);
    expect(runSummaryLine('Codex', 'Done.', many)!.endsWith('/General/19.md, and 5 more')).toBe(true);
  });
});
