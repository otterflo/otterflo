import { describe, expect, it } from 'vitest';
import { lineChanges, linesOf, textOf } from '../line-diff.js';

describe('lineChanges', () => {
  it('counts lines added and removed the way a line diff does', () => {
    expect(lineChanges('', '')).toEqual({ added: 0, removed: 0 });
    expect(lineChanges('', 'a\nb\n')).toEqual({ added: 2, removed: 0 });
    expect(lineChanges('a\nb\n', '')).toEqual({ added: 0, removed: 2 });
    expect(lineChanges('a\nb\nc\n', 'a\nb\nc\n')).toEqual({ added: 0, removed: 0 });
    // A changed line is one removed and one added.
    expect(lineChanges('a\nb\nc\n', 'a\nB\nc\n')).toEqual({ added: 1, removed: 1 });
    expect(lineChanges('a\nb\nc\n', 'a\nc\n')).toEqual({ added: 0, removed: 1 });
    expect(lineChanges('a\nc\n', 'a\nb\nc\nd\n')).toEqual({ added: 2, removed: 0 });
    // Moving a line counts it out and back in, not every line between.
    expect(lineChanges('a\nb\nc\nd\n', 'b\nc\nd\na\n')).toEqual({ added: 1, removed: 1 });
    expect(lineChanges('x\ny\nz', 'y\nz\nw')).toEqual({ added: 1, removed: 1 });
  });

  it('reads a final newline as the end of the last line, and CRLF as LF', () => {
    expect(linesOf('a\nb\n')).toEqual(['a', 'b']);
    expect(linesOf('a\r\nb')).toEqual(['a', 'b']);
    expect(lineChanges('a\nb', 'a\nb\n')).toEqual({ added: 0, removed: 0 });
    expect(lineChanges('a\r\nb\r\n', 'a\nb\n')).toEqual({ added: 0, removed: 0 });
  });

  it('settles for a count by line on a comparison too large to finish quickly', () => {
    const before = Array.from({ length: 30_000 }, (_, i) => `line ${i}`).join('\n');
    const after = Array.from({ length: 30_000 }, (_, i) => `line ${(i * 7919) % 30_000} changed`).join('\n');
    const started = Date.now();
    expect(lineChanges(before, after)).toEqual({ added: 30_000, removed: 30_000 });
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe('textOf', () => {
  it('reads UTF-8 text, and nothing else', () => {
    expect(textOf(Buffer.from('héllo\n'))).toBe('héllo\n');
    expect(textOf(Buffer.from([0x61, 0x00, 0x62]))).toBeNull();
    expect(textOf(Buffer.from([0xff, 0xfe, 0x41]))).toBeNull();
  });
});
