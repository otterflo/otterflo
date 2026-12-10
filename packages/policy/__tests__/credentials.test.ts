import { describe, expect, it } from 'vitest';
import {
  anthropicTokenFinding,
  bytesHoldAnthropicToken,
  holdsAnthropicToken,
  maskAnthropicTokens,
  maskAnthropicTokensIn,
  valueHoldsAnthropicToken,
} from '../index.js';
import { caseBytes, expandCase as expand, readCases } from '../cases.js';

const cases = readCases('credentials');

describe('text shaped like an Anthropic credential (cases/credentials.json)', () => {
  it.each(cases.text.map((each) => [JSON.stringify(each.text), each] as const))('%s', (_name, each) => {
    const text = expand(each.text) as string;
    expect(holdsAnthropicToken(text)).toBe(each.holds);
    expect(maskAnthropicTokens(text)).toBe(expand(each.masked));
    expect(holdsAnthropicToken(maskAnthropicTokens(text))).toBe(false);
  });

  it.each(cases.bytes.map((each) => [each.name, each] as const))('in bytes: %s', (_name, each) => {
    expect(bytesHoldAnthropicToken(caseBytes(each.bytes))).toBe(each.holds);
  });

  it.each(cases.values.map((each) => [each.name, each] as const))('in a value: %s', (_name, each) => {
    const value = expand(each.value);
    expect(anthropicTokenFinding(value)).toBe(each.finding);
    expect(valueHoldsAnthropicToken(value)).toBe(each.finding !== null);
    const masked = maskAnthropicTokensIn(value);
    expect(masked).toEqual(expand(each.masked));
    expect(anthropicTokenFinding(masked)).toBeNull();
  });
});
