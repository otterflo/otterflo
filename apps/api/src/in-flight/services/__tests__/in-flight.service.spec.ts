import { describe, expect, it } from 'vitest';
import { carried } from '../in-flight.service.js';

const review = (files: number, kept: number, rewound: number, pullRequest: { state: string } | null = null) => ({
  files,
  kept,
  rewound,
  lines: { added: 0, removed: 0 },
  pullRequest: pullRequest ? { number: 1, state: pullRequest.state, checks: null } : null,
});

describe('In flight\'s "Agents at work" (contracts/agent-swarms.md, "In flight")', () => {
  it('keeps an agent while it goes, or waits for review: files not kept or rewound, or its pull request open', () => {
    expect(carried({ state: 'working', review: null })).toBe(true);
    expect(carried({ state: 'pending', review: null })).toBe(true);
    expect(carried({ state: 'finished', review: review(3, 1, 0) })).toBe(true);
    expect(carried({ state: 'finished', review: review(2, 1, 1) })).toBe(false);
    expect(carried({ state: 'finished', review: review(0, 0, 0, { state: 'open' }) })).toBe(true);
    expect(carried({ state: 'finished', review: review(0, 0, 0, { state: 'merged' }) })).toBe(false);
    expect(carried({ state: 'failed', review: null })).toBe(false);
  });
});
