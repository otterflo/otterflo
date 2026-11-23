import { describe, expect, it, vi } from 'vitest';
import { clipText, safeJson, safeText } from '../text.js';

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe('text for run events', () => {
  it('drops NUL and replaces half a surrogate pair, which Postgres refuses', () => {
    expect(safeText('a\u0000b')).toBe('ab');
    expect(safeText('😀'.slice(0, 1))).toBe('�');
    expect(safeText(`x${'😀'.slice(1)}y`)).toBe('x�y');
    expect(safeText('Grüße 😀')).toBe('Grüße 😀');
  });

  it('cuts on character boundaries, counting an emoji once', () => {
    const text = '😀'.repeat(300);
    const cut = clipText(text, 280);
    expect(Array.from(cut)).toHaveLength(280);
    expect(cut.endsWith('😀…')).toBe(true);
    expect(cut).not.toMatch(LONE);
    // "…".slice() would have left half an emoji here.
    expect(`${text.slice(0, 279)}…`).toMatch(LONE);
    expect(clipText('short', 280)).toBe('short');
    expect(clipText('ab\u0000c', 2)).toBe('a…');
    expect(clipText('abc', 0)).toBe('');
  });

  it('cuts a huge text without reading past what it keeps', () => {
    const huge = `${'😀'.repeat(10)}${'a\u0000'.repeat(20_000_000)}`;
    const from = vi.spyOn(Array, 'from');
    const cut = clipText(huge, 280);
    // Never more than 2 × max units split into characters (it used to be all 40 million).
    const longest = Math.max(0, ...from.mock.calls.map(([value]) => (typeof value === 'string' ? value.length : 0)));
    from.mockRestore();
    expect(longest).toBeLessThanOrEqual(560);
    expect(Array.from(cut)).toHaveLength(280);
    expect(cut.startsWith('😀'.repeat(10))).toBe(true);
    expect(cut).not.toMatch(LONE);
    expect(cut).not.toContain('\u0000');
    // A cut that falls inside an emoji keeps none of it.
    expect(clipText(`ab${'😀'.repeat(10)}`, 3)).toBe('ab…');
  });

  it('makes every string in an event safe, keys too', () => {
    const data = { summary: 'Done\u0000.', nested: [{ text: '😀'.slice(0, 1) }], ['k\u0000ey']: 1, usage: { costCents: null }, n: 3 };
    expect(safeJson(data)).toEqual({ summary: 'Done.', nested: [{ text: '�' }], key: 1, usage: { costCents: null }, n: 3 });
    expect(safeJson('plain')).toBe('plain');
    expect(safeJson(null)).toBeNull();
  });
});
