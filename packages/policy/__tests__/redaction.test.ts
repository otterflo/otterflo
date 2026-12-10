import { describe, expect, it } from 'vitest';
import { MAX_INPUT_BYTES, namesSecret, redactInput, SECRET_WORDS } from '../index.js';
import { expandCase as expand, readCases } from '../cases.js';

const { cases } = readCases('redaction');
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

describe('a tool input on a card or a step (cases/redaction.json)', () => {
  it.each(cases.map((each) => [each.name, each] as const))('%s', (_name, each) => {
    const output = redactInput(expand(each.input));
    expect(output).toEqual(expand(each.output));
    expect(bytes(output)).toBeLessThanOrEqual(MAX_INPUT_BYTES);
    // What the runner and the agent send, the API redacts again on its way in: nothing changes.
    expect(redactInput(output)).toEqual(output);
  });
});

describe('what only JavaScript can send', () => {
  it('reads undefined as no input', () => {
    expect(redactInput(undefined)).toEqual({});
  });

  it('keeps a key named __proto__ as a key, never as the prototype', () => {
    const output = redactInput(JSON.parse('{"__proto__": {"apiKey": "k"}, "b": 2}'));
    expect(Object.getPrototypeOf(output)).toBe(Object.prototype);
    expect(Object.keys(output)).toEqual(['__proto__', 'b']);
    expect(JSON.stringify(output)).toBe('{"__proto__":{"apiKey":"[removed]"},"b":2}');
  });

  it('names a secret by its words alone', () => {
    expect(SECRET_WORDS.every((word) => namesSecret(word.toUpperCase()) && namesSecret(`x_${word}_y`))).toBe(true);
    expect(namesSecret('path')).toBe(false);
  });
});
