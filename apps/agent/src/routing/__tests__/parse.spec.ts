import { describe, expect, it } from 'vitest';
import { parseEffort, parseRouting } from '../parse.js';
import { candidate, routingFile } from './fixtures.js';

describe('effort in the run file', () => {
  it('reads each level and falls back to medium', () => {
    for (const level of ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']) expect(parseEffort(level)).toBe(level);
    expect(parseEffort(undefined)).toBe('medium');
    expect(parseEffort(null)).toBe('medium');
    expect(parseEffort('extreme')).toBe('medium');
    expect(parseEffort(3)).toBe('medium');
  });
});

describe('routing in the run file', () => {
  it('is null when it is missing or has no usable default', () => {
    expect(parseRouting(undefined)).toBeNull();
    expect(parseRouting(null)).toBeNull();
    expect(parseRouting([])).toBeNull();
    expect(parseRouting(routingFile({ default: null }))).toBeNull();
    // A default without the run's token can't be called.
    expect(parseRouting(routingFile({ default: { ...candidate('anthropic', 'claude-sonnet-5-5', 'medium'), apiKey: '' } }))).toBeNull();
  });

  it('reads the table, the default and the classifier', () => {
    const routing = parseRouting(
      routingFile({ classifier: { provider: 'typesafe', id: 'jev-latest', api: 'typesafe-system-one', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' } }),
    )!;
    expect(routing.classes).toEqual(['quick', 'writing', 'analysis', 'reasoning', 'design', 'vision']);
    expect(routing.default).toMatchObject({ provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic', thinking: 'medium', images: true });
    expect(routing.table.writing?.medium?.map((c) => c.id)).toEqual(['claude-sonnet-5-5', 'gemini-4-carbon']);
    expect(routing.table.writing?.medium?.[1]?.api).toBe('openai');
    expect(routing.classifier).toEqual({ provider: 'typesafe', id: 'jev-latest', api: 'typesafe-system-one', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' });
  });

  it('leaves out what it cannot use, and keeps working', () => {
    const routing = parseRouting({
      classes: ['writing', 'poetry', 'vision'],
      table: {
        writing: {
          medium: [{ provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'grpc', baseUrl: 'x', apiKey: 'y' }, candidate('anthropic', 'claude-haiku-5-5', 'turbo')],
          extreme: [candidate('anthropic', 'claude-opus-5-5', 'max')],
          high: [],
        },
        poetry: { medium: [candidate('anthropic', 'claude-opus-5-5', 'max')] },
        vision: { medium: [{ id: 'no-provider' }] },
      },
      default: candidate('anthropic', 'claude-sonnet-5-5', 'medium'),
      classifier: { provider: 'typesafe' },
    })!;
    // The bad api, the unknown effort, the empty list, the unknown class and the class left empty are gone.
    expect(Object.keys(routing.table)).toEqual(['writing']);
    expect(Object.keys(routing.table.writing!)).toEqual(['medium']);
    // An unknown thinking level reads as medium.
    expect(routing.table.writing!.medium).toEqual([expect.objectContaining({ id: 'claude-haiku-5-5', thinking: 'medium' })]);
    expect(routing.classes).toEqual(['writing']);
    expect(routing.classifier).toBeNull();
  });

  it('takes the table rows as the classes when the list is missing', () => {
    const file = routingFile();
    delete file.classes;
    expect(parseRouting(file)!.classes).toEqual(['quick', 'writing', 'analysis', 'reasoning', 'design', 'vision']);
  });
});
