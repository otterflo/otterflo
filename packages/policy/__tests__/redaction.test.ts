import { describe, expect, it } from 'vitest';
import { foldBudget, hidesValue, MAX_INPUT_BYTES, namesSecret, redactInput, SECRET_WORDS } from '../index.js';
import { expandCase as expand, readCases } from '../cases.js';

const { cases, budgets } = readCases('redaction');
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

describe('the folding budget, one per input (cases/redaction.json, budgets)', () => {
  it.each(budgets.map((each) => [each.name, each] as const))('%s', (_name, each) => {
    const budget = foldBudget(each.budget);
    expect(each.keys.map(([key, value]) => hidesValue(expand(key) as string, expand(value), budget))).toEqual(each.hidden);
  });

  it('keeps a hostile input cheap: keys that fold 18 times over stop at the budget', () => {
    // 2,400 keys of about 4,000 ligatures each, 9.6 MB of JSON: folded whole, 170 million characters.
    const input = Array.from({ length: 12 }, (_, group) => Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${'\ufdfa'.repeat(3990)}${group}_${i}`, 1])));
    // CPU time of this thread, not the wall clock: on CI the other packages' tests run beside this
    // one, and waiting for a core isn't work this input caused.
    const started = cpuMs();
    const output = redactInput(input);
    expect(cpuMs() - started).toBeLessThan(5_000);
    expect(output).toEqual({ note: 'The input was too large to show.', inputTruncated: true });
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

/** This thread's CPU time so far, in milliseconds (the process's where Node can't say). */
function cpuMs(): number {
  const usage = (process as { threadCpuUsage?: () => NodeJS.CpuUsage }).threadCpuUsage?.() ?? process.cpuUsage();
  return (usage.user + usage.system) / 1000;
}

