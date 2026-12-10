import { describe, expect, it } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import type { CustomPrice } from '../../lib/prices.js';
import type { ModelPricesService } from '../model-prices.service.js';
import { imageBudgetWords, imageRunWords, includedShort, LedgerService } from '../ledger.service.js';

describe('included AI with money left, but less than a call needs', () => {
  it('says how much the call needs and how much is left, and when it starts again', () => {
    expect(includedShort('month', '2026-12-01', { needCents: 118.4, leftCents: 117 })).toEqual({
      message: "This run's next call needs about $1.18 and this month's included AI has $1.17 left. Add your own model key in Settings › Models, or wait until Jan 1.",
      summary: "This month's included AI has $1.17 left, less than the run's next call needs.",
    });
    expect(includedShort('month', '2026-07-01', { needCents: 40, leftCents: 12 }).message).toContain('wait until Aug 1.');
    expect(includedShort('day', '2026-12-01', { needCents: 40, leftCents: 12 }).message).toBe(
      "This run's next call needs about $0.40 and today's included AI has $0.12 left. Add your own model key in Settings › Models, or wait until tomorrow.",
    );
    expect(includedShort('month', '2026-12-01', { needCents: 40, leftCents: 12, who: 'answer' }).summary).toBe(
      "This month's included AI has $0.12 left, less than this answer needs.",
    );
  });
});

describe('an image the budgets have no room for (contracts/spend.md, "Images")', () => {
  const budget = { budgetId: 'b1', scope: 'team' as const, subjectId: 't1', name: 'Marketing', limitCents: 10_000, spentCents: 9_980, heldCents: 0 };

  it('says what is left, what the image could cost, and that none was made', () => {
    expect(imageBudgetWords(budget, '2026-12-01', 51.7)).toBe("Marketing's budget for December has $0.20 left, less than this image could cost ($0.52). No image was made. An owner or admin can raise the budget.");
    expect(imageBudgetWords({ ...budget, spentCents: 10_000 }, '2026-12-01', 51.7)).toBe("Marketing's budget for December is spent. No image was made. An owner or admin can raise the budget.");
    expect(imageRunWords(500, 30, 51.7)).toBe('This run has $0.30 left of its spending limit of $5.00, less than this image could cost ($0.52). No image was made.');
    expect(includedShort('month', '2026-12-01', { needCents: 51.7, leftCents: 20, who: 'image' })).toEqual({
      message: "This image needs about $0.52 and this month's included AI has $0.20 left. Add your own model key in Settings › Models, or wait until Jan 1.",
      summary: "This month's included AI has $0.20 left, less than this image needs.",
    });
  });
});

/** The ledger on stand-ins: the deployment includes `scripted-model` at $4 in and $20 out, and the workspace priced it $0 itself. */
function ledger(): LedgerService {
  const env = {
    INCLUDED_MODELS_PROVIDER: 'openai-compatible',
    INCLUDED_MODELS: ['scripted-model'],
    INCLUDED_FAST_MODEL: undefined,
    INCLUDED_MODELS_API_KEY: 'k',
    INCLUDED_MODELS_BASE_URL: 'http://llm:8000/v1',
    INCLUDED_PRICE_INPUT_USD_PER_MTOK: 4,
    INCLUDED_PRICE_OUTPUT_USD_PER_MTOK: 20,
    INCLUDED_IMAGE_MODELS: [],
    INCLUDED_MONTHLY_CENTS: 100,
    INCLUDED_DAILY_CENTS: 150,
  } as unknown as Env;
  const own: CustomPrice[] = [{ model: 'scripted-model', input: 0, output: 0, cachedInput: null }];
  const prices = { forProvider: async () => own } as unknown as ModelPricesService;
  return new LedgerService({} as never, {} as never, prices, env);
}

describe("a call's floor on the included models", () => {
  const model = { provider: 'openai-compatible', id: 'scripted-model' };

  it('is held at the operator’s price, never a workspace’s own $0 for the same model', async () => {
    // 32,000 tokens in at $4 and 4,096 out at $20 a million: 20.99 cents, rounded up.
    expect(await ledger().callFloor('w', model, { included: true })).toBe(21);
    // On the workspace's own provider, its own price counts: $0, so the least any call needs.
    expect(await ledger().callFloor('w', model, { included: false })).toBe(10);
  });
});
