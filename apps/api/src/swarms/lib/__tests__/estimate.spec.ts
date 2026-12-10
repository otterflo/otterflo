import { describe, expect, it } from 'vitest';
import { buildEstimate, estimateWords, startQuestion } from '../estimate.js';

const cloud = { where: 'cloud', name: 'Otterflo cloud', billing: { model: 'keys' as const, compute: 'otterflo' as const } };
const server = { where: 'runner:7b2e1c3d-0000-4000-8000-000000000001', name: 'Build server', billing: { model: 'keys' as const, compute: 'own' as const } };
const slice = { maxCostCents: 100, maxMinutes: 15 };

describe('the estimate', () => {
  it('adds up the slices, by place, and the sandbox minutes on Otterflo’s time', () => {
    const estimate = buildEstimate([{ slice, place: cloud }, { slice, place: cloud }, { slice, place: server }], 540);
    expect(estimate).toEqual({
      helpers: 3,
      maxCostCents: 300,
      maxMinutes: 45,
      sandboxMinutes: 30,
      places: [
        { ...cloud, helpers: 2 },
        { ...server, helpers: 1 },
      ],
      plan: null,
      includedMinutesLeft: 540,
    });
  });

  it("words it as the start card's line", () => {
    const four = buildEstimate(Array(4).fill({ slice, place: cloud }), 540);
    expect(estimateWords(four, 'Acme')).toBe(
      "Up to 4 subagents · up to $4.00 and 60 minutes · in Otterflo cloud on Acme's keys · up to 60 of the 540 included minutes left this month",
    );
    const mixed = buildEstimate([{ slice, place: cloud }, { slice, place: server }], null);
    expect(estimateWords(mixed, 'Acme')).toBe("Up to 2 subagents · up to $2.00 and 30 minutes · in Otterflo cloud (1) and on Build server (1) on Acme's keys");
    const over = buildEstimate(Array(2).fill({ slice, place: cloud }), 20);
    expect(estimateWords(over, 'Acme')).toBe(
      "Up to 2 subagents · up to $2.00 and 30 minutes · in Otterflo cloud on Acme's keys · up to 30 minutes of Otterflo cloud time, with 20 included minutes left this month",
    );
  });

  it('asks the start card’s question from the pool', () => {
    const three = buildEstimate(Array(3).fill({ slice, place: cloud }), null);
    expect(startQuestion(three, { maxCostCents: 500, maxMinutes: 60 })).toBe(
      "Start 3 subagents? Up to $3.00 and 45 minutes of Otterflo cloud time, from this run's $5.00 and 60 minutes.",
    );
    const one = buildEstimate([{ slice, place: server }], null);
    expect(startQuestion(one, { maxCostCents: 2000, maxMinutes: 120 }, 'pool')).toBe("Start 1 subagent? Up to $1.00 and 15 minutes, from your pool's $20.00 and 120 minutes.");
  });
});
