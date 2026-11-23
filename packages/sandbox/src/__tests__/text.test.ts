import { describe, expect, it, vi } from 'vitest';
import { clipBytes, clipText, safeText, tailText } from '../text.js';

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe('text that leaves a sandbox', () => {
  it('drops NUL and replaces half a surrogate pair', () => {
    expect(safeText('a\u0000b')).toBe('ab');
    expect(safeText(`x${'😀'.slice(0, 1)}`)).toBe('x�');
  });

  it('cuts titles and summaries between characters', () => {
    const title = clipText(`Run ${'😀'.repeat(100)}`, 80);
    expect(Array.from(title)).toHaveLength(80);
    expect(title.endsWith('…')).toBe(true);
    expect(title).not.toMatch(LONE);
    expect(clipText('short', 80)).toBe('short');
  });

  it('keeps the end of a log without starting in the middle of a character', () => {
    const tail = tailText(`start ${'😀'.repeat(10)}`, 5);
    expect(tail).toBe('😀'.repeat(5));
    expect(tail).not.toMatch(LONE);
    expect(tailText('short', 10)).toBe('short');
  });

  it('reads no more of a huge text than it keeps', () => {
    const huge = 'x\u0000'.repeat(20_000_000);
    const from = vi.spyOn(Array, 'from');
    // Only the first 160 units are read: 80 x's once the NULs go, cut to 79 and "…".
    expect(clipText(huge, 80)).toBe(`${'x'.repeat(79)}…`);
    expect(tailText(`${huge}${'😀'.repeat(3)}`, 3)).toBe('😀'.repeat(3));
    const longest = Math.max(0, ...from.mock.calls.map(([value]) => (typeof value === 'string' ? value.length : 0)));
    from.mockRestore();
    expect(longest).toBeLessThanOrEqual(160);
  });

  it('cuts to a number of UTF-8 bytes between characters', () => {
    expect(clipBytes('aé😀b', 3)).toBe('aé');
    expect(clipBytes('aé😀b', 7)).toBe('aé😀');
    expect(clipBytes('plain', 100)).toBe('plain');
  });
});
