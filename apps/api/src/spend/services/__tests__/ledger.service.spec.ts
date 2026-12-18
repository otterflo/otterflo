import { randomUUID } from 'node:crypto';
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
function ledger(dataSource: unknown = {}): LedgerService {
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
  const notices = { reached: async () => undefined };
  return new LedgerService(dataSource as never, notices as never, prices, env);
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

/**
 * A stand-in database for a held call: the included caps' month and day, the spend totals' updates
 * and `pull_request_rewrites`' rows. Every other query answers nothing (no budgets).
 */
function heldCallsDb(spent: { month: number; day: number } = { month: 0, day: 0 }) {
  const caps = { month: { spent: spent.month, held: 0 }, day: { spent: spent.day, held: 0 } };
  const totals: Array<{ scope: string; subject: string; spent: number; held: number }> = [];
  const rewrites = new Map<string, { team_id: string | null; included: boolean; included_day: string | null; held_cents: number; spent_cents: number; settled: boolean; row: unknown[] }>();
  const query = async (sql: string, params: unknown[] = []) => {
    const at = (n: number) => params[n] as never;
    if (sql.includes('SELECT "spent_cents", "held_cents" FROM "included_spend" WHERE')) return [{ spent_cents: String(caps.month.spent), held_cents: String(caps.month.held) }];
    if (sql.includes('SELECT "spent_cents", "held_cents" FROM "included_spend_daily" WHERE')) return [{ spent_cents: String(caps.day.spent), held_cents: String(caps.day.held) }];
    if (sql.includes('UPDATE "included_spend" SET')) {
      caps.month.spent += Number(at(2));
      caps.month.held = Math.max(0, caps.month.held + Number(at(3)));
    } else if (sql.includes('UPDATE "included_spend_daily" SET')) {
      caps.day.spent += Number(at(1));
      caps.day.held = Math.max(0, caps.day.held + Number(at(2)));
    } else if (sql.includes('UPDATE "spend_totals" SET')) {
      totals.push({ scope: at(2), subject: at(3), spent: Number(at(4)), held: Number(at(5)) });
    } else if (sql.includes('INSERT INTO "pull_request_rewrites"')) {
      rewrites.set(at(0), { team_id: at(3), included: at(10), included_day: at(11), held_cents: Number(at(12)), spent_cents: 0, settled: false, row: params });
    } else if (sql.includes('FROM "pull_request_rewrites" WHERE "id" = $1 FOR UPDATE')) {
      const row = rewrites.get(at(0));
      return row ? [{ workspace_id: 'w', user_id: 'u-alex', team_id: row.team_id, month: '2026-12-01', included: row.included, included_day: row.included_day, held_cents: String(row.held_cents), settled_at: row.settled ? new Date() : null }] : [];
    } else if (sql.includes('UPDATE "pull_request_rewrites" SET')) {
      const row = rewrites.get(at(0))!;
      Object.assign(row, { spent_cents: Number(at(2)), held_cents: 0, settled: true });
    }
    return [];
  };
  const manager = { query };
  return { caps, totals, rewrites, dataSource: { query, manager, transaction: async <T>(work: (tx: typeof manager) => Promise<T>) => work(manager) } };
}

describe("a pull request's AI-written description on the included models (contracts/pull-request-review.md)", () => {
  const model = { provider: 'openai-compatible', id: 'scripted-model' };
  const hold = (answerId: string, worstCents: number) => ({
    answerId,
    workspaceId: 'w',
    userId: 'u-alex',
    parentId: null,
    model,
    month: '2026-12-01',
    included: true,
    worstCents,
    priced: true,
    pullRequest: { teamId: 't-studio', mode: 'open' as const, runId: null, mountId: 'm', number: null },
  });

  it('holds its worst case from the included caps as well as the budgets, and charges them what it used', async () => {
    const db = heldCallsDb();
    const id = randomUUID();
    await ledger(db.dataSource).holdAnswer(hold(id, 30));
    expect(db.caps).toEqual({ month: { spent: 0, held: 30 }, day: { spent: 0, held: 30 } });
    // Kept as a held call, with the day it counts in, and charged to the task's team as the run was.
    expect(db.rewrites.get(id)).toMatchObject({ team_id: 't-studio', included: true, held_cents: 30 });
    expect(db.rewrites.get(id)!.included_day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(db.totals.map((total) => total.scope).sort()).toEqual(['person', 'team', 'workspace']);

    const settled = await ledger(db.dataSource).settleAnswer(id, { status: 'finished', chargeCents: 12, costCents: 12, inputTokens: 2_000, outputTokens: 150 }, 'pull_request_rewrites');
    expect(settled).toBe(true);
    expect(db.caps).toEqual({ month: { spent: 12, held: 0 }, day: { spent: 12, held: 0 } });
    expect(db.rewrites.get(id)).toMatchObject({ spent_cents: 12, held_cents: 0, settled: true });
    // Settled once.
    expect(await ledger(db.dataSource).settleAnswer(id, { status: 'finished', chargeCents: 12, costCents: 12, inputTokens: 0, outputTokens: 0 }, 'pull_request_rewrites')).toBe(false);
    expect(db.caps.month.spent).toBe(12);
  });

  it("is refused, and nothing is recorded, when this month's included AI has less left than it could cost", async () => {
    const db = heldCallsDb({ month: 90, day: 0 });
    const refused = ledger(db.dataSource).holdAnswer(hold(randomUUID(), 30));
    await expect(refused).rejects.toMatchObject({ code: 'included_spent', message: "This month's included AI has $0.10 left, less than this description needs." });
    expect(db.rewrites.size).toBe(0);
    expect(db.caps.month.held).toBe(0);
  });
});
