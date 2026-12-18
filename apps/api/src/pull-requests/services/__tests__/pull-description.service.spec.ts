import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import type { Keyring } from '../../../encryption/lib/keyring.js';
import type { RedisService } from '../../../redis/services/redis.service.js';
import type { AnswerModel, AnswerModelsService } from '../../../search-answers/services/answer-models.service.js';
import type { AnswerHold, AnswerOutcome, HeldCallTable, LedgerService } from '../../../spend/services/ledger.service.js';
import { type OpenWrite, PullDescriptionService } from '../pull-description.service.js';
import type { PullGithubService } from '../pull-github.service.js';
import type { PullReadsService } from '../pull-reads.service.js';
import type { PullRecordsService } from '../pull-records.service.js';
import type { PullWritesService } from '../pull-writes.service.js';

/** The deployment's included fast model, priced by the operator. */
const included: AnswerModel = {
  model: { provider: 'openai-compatible', id: 'scripted-model' },
  api: 'chat',
  label: 'Included models',
  target: { api: 'chat', url: 'http://llm.invalid/v1', key: 'k', model: 'scripted-model' } as never,
  included: true,
  cloud: false,
  prices: { custom: [{ model: 'scripted-model', input: 4, output: 20, cachedInput: null }] },
  allowPrivate: true,
};

const MONTH_SPENT = "This month's included AI is used up.";

/** The service on stand-ins: the ledger records each hold and settle, and refuses holds with `refuse`. */
function service(model: AnswerModel, ledgerRefuses: AppError | null, mintFails = false) {
  const holds: AnswerHold[] = [];
  const settles: Array<{ id: string; outcome: AnswerOutcome; table: HeldCallTable | undefined }> = [];
  const stale: Array<HeldCallTable | undefined> = [];
  const ledger = {
    holdAnswer: async (hold: AnswerHold) => {
      holds.push(hold);
      if (ledgerRefuses) throw ledgerRefuses;
    },
    settleAnswer: async (id: string, outcome: AnswerOutcome, table?: HeldCallTable) => {
      settles.push({ id, outcome, table });
      return true;
    },
    settleStaleAnswers: async (_workspaceId: string, _minutes: number, table?: HeldCallTable) => {
      stale.push(table);
      return 0;
    },
  } as unknown as LedgerService;
  const models = {
    resolve: async () => model,
    mintCloud: async () => {
      if (mintFails) throw new AppError('unavailable', "Otterflo Cloud's models can't be reached right now.", 503);
      throw new Error('not called');
    },
  } as unknown as AnswerModelsService;
  // A comparison at open; a pull request's commits for Rewrite with AI.
  const github = { reader: {}, call: async (_ctx: unknown, _as: unknown, request: unknown) => (JSON.stringify(request).includes('compare') ? { commits: [], files: [] } : []) } as unknown as PullGithubService;
  const ctx = { actor: { userId: 'u-alex' }, mount: { id: 'm1', repo: 'acme/api', workspaceId: 'w1' }, link: {}, number: 318 };
  const reads = {
    view: async () => ({ ctx, pull: { title: 'Retry-After on 429s', body: 'Old words.' }, conversation: null }),
    rawFiles: async () => [],
  } as unknown as PullReadsService;
  const writes = { actorFor: async () => ({}) } as unknown as PullWritesService;
  const redis = { client: { get: async () => null, set: async () => 'OK', del: async () => 1 } } as unknown as RedisService;
  const keyring = { sealer: () => ({ seal: (text: string) => text, openText: (text: string) => text }) } as unknown as Keyring;
  const description = new PullDescriptionService(models, ledger, github, reads, {} as PullRecordsService, writes, redis, keyring);
  return { description, holds, settles, stale };
}

const open: OpenWrite = {
  branchId: 'b1',
  workspaceId: 'w1',
  userId: 'u-alex',
  teamId: 't-studio',
  runId: '7b0f1a52-6b1f-4a4e-9a51-0d3c7f0e2a10',
  mountId: 'm1',
  repo: 'acme/api',
  link: {} as OpenWrite['link'],
  baseBranch: 'main',
  branch: 'alex/retry-after',
  conversation: { kind: 'task', title: 'Retry-After on 429s', description: 'Return Retry-After on rate-limited responses.' },
  runSummary: 'Returned Retry-After, rounded up, with a test.',
  earlierSummaries: [],
};

describe('AI-written pull request descriptions count against the included caps (contracts/spend.md, "Included AI")', () => {
  it("at open: held as one of the ledger's held calls on the included models, charged to the task's team, and the run's summary when the caps are spent", async () => {
    const { description, holds, stale } = service(included, new AppError('included_spent', MONTH_SPENT, 403));
    expect(await description.write(open)).toEqual({ fallback: 'included_spent' });
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({
      workspaceId: 'w1',
      userId: 'u-alex',
      model: { provider: 'openai-compatible', id: 'scripted-model' },
      included: true,
      priced: true,
      pullRequest: { teamId: 't-studio', mode: 'open', runId: open.runId, mountId: 'm1', number: null },
    });
    expect(holds[0]!.worstCents).toBeGreaterThan(0);
    // Rewrites left unsettled are settled from the same table.
    expect(stale).toEqual(['pull_request_rewrites']);
  });

  it("Rewrite with AI: refused with the included caps' words when they are spent", async () => {
    const { description, holds } = service(included, new AppError('included_spent', MONTH_SPENT, 403));
    const actor = { userId: 'u-alex', name: 'Alex Morgan', email: 'alex@acme.example', image: null, apiKey: null, activeWorkspaceId: 'w1' };
    await expect(description.rewrite(actor as never, 'm1', 318, 'Shorter')).rejects.toMatchObject({ code: 'included_spent', message: MONTH_SPENT });
    expect(holds[0]).toMatchObject({ included: true, pullRequest: { teamId: null, mode: 'rewrite', runId: null, mountId: 'm1', number: 318 } });
  });

  it('a call that never went out is settled in pull_request_rewrites for nothing, letting go of its hold', async () => {
    const { description, holds, settles } = service({ ...included, included: false, cloud: true, target: null }, null, true);
    expect(await description.write(open)).toEqual({ fallback: 'unavailable' });
    expect(settles).toEqual([{ id: holds[0]!.answerId, outcome: { status: 'failed', chargeCents: 0, costCents: null, inputTokens: 0, outputTokens: 0 }, table: 'pull_request_rewrites' }]);
  });
});
