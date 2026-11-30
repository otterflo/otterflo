import { describe, expect, it } from 'vitest';
import { GREP_CHECK, GREP_SKIP, GREP_WINDOW, grepColumns, grepReadOf, MAX_GREP_LEAD, partWindows } from '../grep-text.js';
import { cleanText, splitParts } from '../text.js';

const bytes = (text: string) => new TextEncoder().encode(text);

describe("grep's view of a file", () => {
  it('reads bytes as grep does: binary skipped, invalid UTF-8 checked, a byte order mark kept', () => {
    expect(grepReadOf(bytes('a\u0000b'))).toEqual({ kind: 'skip' });
    // NUL after the first 8 KiB is text to grep.
    expect(grepReadOf(bytes(`${'x'.repeat(9000)}\u0000`))).toEqual({ kind: 'text', text: `${'x'.repeat(9000)}\u0000` });
    expect(grepReadOf(new Uint8Array([0x61, 0xff, 0x62]))).toEqual({ kind: 'check' });
    expect(grepReadOf(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toEqual({ kind: 'text', text: '\uFEFFhi' });
  });

  it('is exact only when grep reads exactly the stored text', () => {
    expect(grepColumns({ kind: 'text', text: 'plain text\n' }, 'plain text\n')).toEqual({ state: 'exact', before: '', after: '' });
    // The index stores a file without its byte order mark: it goes before the first part.
    expect(grepColumns({ kind: 'text', text: '\uFEFFhi' }, 'hi')).toEqual({ state: 'exact', before: '\uFEFF', after: '' });
    // Text the index cleans (decomposed accents, NUL) isn't what grep reads.
    expect(grepColumns({ kind: 'text', text: 'Cafe\u0301' }, 'Cafe\u0301')).toEqual(GREP_CHECK);
    expect(grepColumns({ kind: 'text', text: 'a\u0000b' }, 'a\u0000b')).toEqual(GREP_CHECK);
    expect(grepColumns({ kind: 'check' }, '')).toEqual(GREP_CHECK);
    expect(grepColumns({ kind: 'skip' }, '')).toEqual(GREP_SKIP);
    expect(grepColumns(null, '')).toEqual(GREP_SKIP);
    // A document's extracted text isn't its bytes.
    expect(grepColumns({ kind: 'text', text: '<w:t>Hello</w:t>' }, 'Hello world')).toEqual(GREP_CHECK);
  });

  it("keeps a task file's front matter and trailing space beside its description", () => {
    const text = '---\nid: MKT-12\ntitle: Budget review\n---\n\nCheck the Q4 numbers.\n\n';
    expect(grepColumns({ kind: 'text', text }, 'Check the Q4 numbers.')).toEqual({
      state: 'exact',
      before: '---\nid: MKT-12\ntitle: Budget review\n---\n\n',
      after: '\n\n',
    });
    expect(grepColumns({ kind: 'text', text: '---\nid: MKT-1\n---\n' }, '')).toEqual({ state: 'exact', before: '---\nid: MKT-1\n---\n', after: '' });
    // A task too large for the tasks index is stored without its text: grep reads it.
    expect(grepColumns({ kind: 'text', text: 'x'.repeat(MAX_GREP_LEAD + 1) }, '')).toEqual(GREP_CHECK);
  });

  it('puts every literal of up to 256 characters inside one part and its window', () => {
    // Lines with spaces, long runs of emoji and accents with no space to cut at.
    let text = '';
    for (let i = 0; text.length < 70_000; i++) text += i % 97 === 0 ? `${'é😀'.repeat(700)} ` : `word${i} line ${i}${i % 7 ? ' ' : '\n'}`;
    expect(cleanText(text)).toBe(text);
    const columns = { before: '\uFEFFhead\n', after: '\n\n' };
    const whole = Array.from(columns.before + text + columns.after);
    const parts = splitParts(text);
    expect(parts.length).toBeGreaterThan(3);
    const windows = partWindows(parts, columns);
    expect(Array.from(windows[1]!.before)).toHaveLength(GREP_WINDOW);
    const texts = windows.map((window, i) => window.before + parts[i] + window.after);
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    // Literals across each cut between parts, and many anywhere.
    const starts: number[] = [];
    let offset = Array.from(columns.before).length;
    for (const part of parts.slice(0, -1)) {
      offset += Array.from(part).length;
      for (const back of [1, 2, 100, 255]) starts.push(offset - back);
    }
    for (let i = 0; i < 400; i++) starts.push(random(whole.length - 1));
    for (const start of starts) {
      for (const length of [1, 3, 128, 256]) {
        const literal = whole.slice(start, start + length).join('');
        expect(
          texts.some((window) => window.includes(literal)),
          `${start}+${length}`,
        ).toBe(true);
      }
    }
  });
});
