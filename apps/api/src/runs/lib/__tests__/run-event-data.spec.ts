import { describe, expect, it } from 'vitest';
import {
  MAX_VIEW_ROOTS,
  cleanViewRoots,
  cleanApproval,
  cleanChangedFiles,
  cleanDelta,
  cleanError,
  cleanMessageText,
  cleanPerson,
  cleanStepStarted,
  cleanSummary,
} from '../run-event-data.js';

const id = '7d3f2c1a-5b6e-4f70-8a9b-0c1d2e3f4a5b';
const HALF_EMOJI = '\uD83D';
// What Postgres refuses: NUL anywhere, and a lone surrogate inside jsonb.
const storable = (value: string) => !value.includes('\u0000') && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value);

describe('run event data', () => {
  it("keeps a view.roots' distinct share root ids, at most 500, and nothing else", () => {
    const root = '7a1c2d3e-0000-4000-8000-00000000000a';
    expect(cleanViewRoots([root, root.toUpperCase(), 'Finance', 7, null])).toEqual([root]);
    expect(cleanViewRoots([])).toBeNull();
    expect(cleanViewRoots('7a1c2d3e-0000-4000-8000-00000000000a')).toBeNull();
    const many = Array.from({ length: 600 }, (_, i) => `7a1c2d3e-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect(cleanViewRoots(many)).toHaveLength(MAX_VIEW_ROOTS);
  });

  it('drops NUL and replaces half an emoji in every text the runner sends', () => {
    const text = `a\u0000b${HALF_EMOJI}c`;
    expect(cleanDelta(text)).toBe('ab\uFFFDc');
    expect(cleanMessageText(text)).toBe('ab\uFFFDc');
    expect(cleanSummary(text)).toBe('ab\uFFFDc');
    expect(cleanError(text)).toBe('ab\uFFFDc');
    expect(cleanStepStarted({ stepId: text, tool: { name: text, server: text }, title: text })).toEqual({
      stepId: 'ab\uFFFDc',
      tool: { name: 'ab\uFFFDc', server: 'ab\uFFFDc' },
      title: 'ab\uFFFDc',
    });
    expect(cleanChangedFiles([`/General/${text}.md`])).toEqual(['/General/ab\uFFFDc.md']);
    expect(cleanPerson({ userId: text, name: text })).toEqual({ userId: 'ab\uFFFDc', name: 'ab\uFFFDc' });
    expect(cleanPerson({ name: 'nobody' })).toBeNull();
  });

  it('cuts long text by characters, never through an emoji', () => {
    const summary = cleanSummary(`${'x'.repeat(1998)}😀😀😀`)!;
    expect(Array.from(summary)).toHaveLength(2000);
    expect(summary.endsWith('😀…')).toBe(true);
    expect(storable(summary)).toBe(true);
  });

  it("cleans an approval's input, keys too, and flags one too large to show", () => {
    const approval = cleanApproval({
      id,
      tool: 'write_file',
      title: `Save ${HALF_EMOJI}`,
      input: { [`pa\u0000th`]: '/General/a.md', content: [`x\u0000y`, { deep: HALF_EMOJI }] },
    })!;
    expect(approval.title).toBe('Save \uFFFD');
    expect(approval.input).toEqual({ path: '/General/a.md', content: ['xy', { deep: '\uFFFD' }] });
    // jsonb refuses the escapes JSON.stringify writes for these.
    expect(JSON.stringify(approval)).not.toMatch(/\\u0000|\\ud8/i);
    expect(cleanApproval({ id, tool: 'write_file', input: { content: 'x'.repeat(70_000) } })!.input).toEqual({
      note: 'The input was too large to show.',
      inputTruncated: true,
    });
  });
});
