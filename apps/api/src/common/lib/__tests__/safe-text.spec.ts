import { describe, expect, it } from 'vitest';
import { clipText, safeJson, safeText } from '../safe-text.js';

const WAVE = '\u{1F44B}'; // one emoji, two UTF-16 units
const HIGH = WAVE.charAt(0); // half of it

describe('safeText', () => {
  it('drops NUL and replaces lone surrogates', () => {
    expect(safeText(`a\u0000b`)).toBe('ab');
    expect(safeText(`cut ${HIGH}`)).toBe('cut �');
    expect(safeText(`${WAVE.charAt(1)} low`)).toBe('� low');
  });

  it('keeps whole emoji and other text as they are', () => {
    expect(safeText(`hi ${WAVE} — ok`)).toBe(`hi ${WAVE} — ok`);
  });
});

describe('clipText', () => {
  it('never cuts an emoji in half', () => {
    const text = `${'x'.repeat(9)}${WAVE}${'y'.repeat(5)}`;
    expect(clipText(text, 10)).toBe(`${'x'.repeat(9)}…`);
    expect(clipText(text, 11)).toBe(`${'x'.repeat(9)}${WAVE}…`);
  });

  it('leaves short text alone and handles a zero limit', () => {
    expect(clipText(`ok ${WAVE}`, 4)).toBe(`ok ${WAVE}`);
    expect(clipText('anything', 0)).toBe('');
  });

  it('cleans what it keeps', () => {
    expect(clipText(`a\u0000b`, 5)).toBe('ab');
  });
});

describe('safeJson', () => {
  it('cleans strings and keys at any depth, and leaves other values alone', () => {
    const input = { [`k\u0000`]: [`v${HIGH}`, 1, null, true], nested: { when: new Date(0), text: 'fine' } };
    const output = safeJson(input);
    expect(output).toEqual({ k: ['v�', 1, null, true], nested: { when: new Date(0), text: 'fine' } });
  });
});
