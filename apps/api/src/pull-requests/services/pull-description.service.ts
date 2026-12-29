import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';
import type { GithubLink } from '../../github/lib/github-provider.js';
import type { OpenedBody } from '../../github/services/pull-opener.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { ModelHttpError, postStream } from '../../search-answers/lib/model-http.js';
import { describeRefusal, modelRequest, ModelStreamReader, type ModelTarget } from '../../search-answers/lib/model-stream.js';
import { promptBytes, type Prompt } from '../../search-answers/lib/prompt.js';
import { type AnswerModel, AnswerModelsService } from '../../search-answers/services/answer-models.service.js';
import { chargeFor } from '../../search-answers/services/search-answers.service.js';
import { monthOf } from '../../spend/lib/budget-math.js';
import { highestRates, worstCaseCents } from '../../spend/lib/model-rates.js';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { type DescriptionInputs, descriptionPrompt, filesRead, readOpenAnswer, readRewriteAnswer, readRewriteFiles } from '../lib/description-prompt.js';
import { type FileWords, fileWords } from '../lib/file-words.js';
import { githubPulls } from '../lib/github-pulls.js';
import { diffFiles, type GithubFile } from '../lib/patches.js';
import type { PullRewrite } from '../lib/pull-types.js';
import { PullGithubService, type PullCtx } from './pull-github.service.js';
import { PullReadsService } from './pull-reads.service.js';
import { type LinkedConversation, PullRecordsService } from './pull-records.service.js';
import { PullWritesService } from './pull-writes.service.js';

/** The answer at most, in output tokens: its worst case is held for it. */
export const DESCRIPTION_MAX_TOKENS = 2_048;
/** A prompt's input tokens are counted at most as its UTF-8 bytes divided by this. */
const BYTES_PER_TOKEN = 3;
/** Rewrite with AI: one call, at most 60 seconds. */
export const REWRITE_TIMEOUT_MS = 60_000;
/** At open: never more than 30 seconds, and the pull request opens with the run's summary. */
export const OPEN_TIMEOUT_MS = 30_000;
/** A rewrite left unsettled this long is settled at its worst case. */
const STALE_MINUTES = 10;
/** How long a written title and body are kept for the run-end listener's retries. */
const KEEP_SECONDS = 60 * 60;

export const descriptionKey = (branchId: string) => `otterflo:github:pull-description:${branchId}`;

/** What the writer at open is given by PullOpenerService. */
export interface OpenWrite {
  branchId: string;
  workspaceId: string;
  /** Whom it is charged to: the task run's person, or who pressed Open pull request. */
  userId: string;
  /** A task's pull request: its team, as the run was charged. */
  teamId: string | null;
  runId: string | null;
  mountId: string;
  repo: string;
  link: GithubLink;
  baseBranch: string;
  branch: string;
  conversation: DescriptionInputs['conversation'];
  runSummary: string | null;
  earlierSummaries: string[];
  /** A title or body the person typed: AI writes only what is left empty. */
  typed?: { title?: string | null; body?: string | null };
}

/** Why the writer at open fell back to the run's summary; logged, never shown on GitHub. */
export type OpenFallback = 'budget_spent' | 'included_spent' | 'model_unpriced' | 'no_model' | 'email_unverified' | 'plan_limit' | 'model_error' | 'bad_answer' | 'timeout' | 'unavailable';

/** A title and body as written at open, and what changed in each file. */
export interface OpenText {
  title: string;
  body: string;
  files?: FileWords[];
}

/** What the writer at open answers: the title and body, or why not. */
export type OpenWritten = OpenText | { fallback: OpenFallback };

/** The seam PullOpenerService calls (contracts/pull-request-review.md, "The title and description at open"). */
export interface PullDescriptionWriter {
  write(input: OpenWrite): Promise<OpenWritten>;
}

class CallFailed extends Error {
  constructor(
    readonly code: OpenFallback,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The AI-written pull request description (contracts/pull-request-review.md, "Rewrite with AI" and
 * "The title and description at open"): one call the API makes on the workspace's fast model,
 * billed like a search answer — the worst case held from the person's, the workspace's (and at
 * open the task team's) monthly budgets and, on the deployment's included models, the included
 * caps first, then charged what it used — and kept in `pull_request_rewrites` without its text,
 * one of the ledger's held-call tables (LedgerService.holdAnswer).
 */
@Injectable()
export class PullDescriptionService implements PullDescriptionWriter {
  private readonly logger = new Logger(PullDescriptionService.name);
  private readonly sealer: Sealer;
  /** How long each call may take; tests shorten them. */
  readonly timeouts = { open: OPEN_TIMEOUT_MS, rewrite: REWRITE_TIMEOUT_MS };

  constructor(
    private readonly models: AnswerModelsService,
    private readonly ledger: LedgerService,
    private readonly github: PullGithubService,
    private readonly reads: PullReadsService,
    private readonly records: PullRecordsService,
    private readonly writes: PullWritesService,
    private readonly redis: RedisService,
    keyring: Keyring,
  ) {
    this.sealer = keyring.sealer('secret-value');
  }

  // --- Rewrite with AI -----------------------------------------------------------------------------

  async rewrite(actor: Actor, mountId: string, number: number, instruction: string | null): Promise<PullRewrite> {
    const view = await this.reads.view(actor, mountId, number);
    // Whoever may edit the description may rewrite it.
    await this.writes.actorFor(actor, view, 'edit');
    const { ctx, pull } = view;
    // What was said in a chat or a task they can't open isn't theirs to read here either.
    const conversation = view.conversation?.readable ? view.conversation : null;
    const [files, commits] = await Promise.all([
      this.reads.rawFiles(ctx).catch(() => [] as GithubFile[]),
      this.github.call<Array<{ commit: { message: string } }>>(ctx, this.github.reader, githubPulls.commits(ctx.mount.repo, number, 1)).catch(() => []),
    ]);
    const diff = diffFiles(files);
    const inputs: DescriptionInputs = {
      title: pull.title,
      description: pull.body ?? '',
      conversation: await this.conversationOf(conversation),
      runSummary: null,
      earlierSummaries: conversation ? await this.records.runSummaries(conversation.branchId, 3) : [],
      commits: commits.map((commit) => commit.commit.message),
      files: diff,
      diff,
      instruction,
    };
    const prompt = descriptionPrompt('rewrite', inputs);
    const outcome = await this.call({
      mode: 'rewrite',
      workspaceId: ctx.mount.workspaceId,
      userId: actor.userId,
      teamId: null,
      runId: null,
      mountId,
      number,
      prompt,
      timeoutMs: this.timeouts.rewrite,
      json: false,
    });
    const body = readRewriteAnswer(outcome.text);
    if (!body) throw new AppError('unavailable', `${outcome.model.label} answered nothing. Try again.`, 503);
    await this.writes.rememberRewrite(actor.userId, mountId, number, body, fileWords(readRewriteFiles(outcome.text), filesRead(prompt, diff)));
    return {
      body,
      model: { provider: outcome.model.model.provider, id: outcome.model.model.id },
      usage: { inputTokens: outcome.inputTokens, outputTokens: outcome.outputTokens, costCents: outcome.costCents === null ? null : Math.round(outcome.costCents * 100) / 100 },
    };
  }

  // --- at open -------------------------------------------------------------------------------------

  /** The title and body at open, or why not: it never throws, and never takes more than 30 seconds. */
  async write(input: OpenWrite): Promise<OpenWritten> {
    const kept = await this.keptFor(input.branchId);
    if (kept) return kept;
    try {
      const ctx: PullCtx = {
        actor: { userId: input.userId, name: '', email: '', image: null, apiKey: null, activeWorkspaceId: input.workspaceId },
        mount: { id: input.mountId, repo: input.repo, workspaceId: input.workspaceId } as PullCtx['mount'],
        link: input.link,
        number: 0,
      };
      const compared = await this.github.call<{ commits?: Array<{ commit: { message: string } }>; files?: GithubFile[] }>(ctx, this.github.reader, githubPulls.compare(input.repo, input.baseBranch, input.branch));
      const diff = diffFiles(compared.files ?? []);
      const prompt = descriptionPrompt('open', {
        title: null,
        description: null,
        conversation: input.conversation,
        runSummary: input.runSummary,
        earlierSummaries: input.earlierSummaries,
        commits: (compared.commits ?? []).map((commit) => commit.commit.message),
        files: diff,
        diff,
        instruction: null,
      });
      const outcome = await this.call({
        mode: 'open',
        workspaceId: input.workspaceId,
        userId: input.userId,
        teamId: input.teamId,
        runId: input.runId,
        mountId: input.mountId,
        number: null,
        prompt,
        timeoutMs: this.timeouts.open,
        json: true,
      });
      const answer = readOpenAnswer(outcome.text);
      if (!answer) {
        this.logger.warn(`The description at open for ${input.repo} ${input.branch} fell back: the answer wasn't the JSON asked for`);
        return { fallback: 'bad_answer' };
      }
      const files = fileWords(answer.files, filesRead(prompt, diff));
      const written: OpenText = { title: input.typed?.title?.trim() || answer.title, body: input.typed?.body?.trim() || answer.body, ...(files.length ? { files } : {}) };
      await this.keep(input.branchId, written);
      return written;
    } catch (error) {
      const code: OpenFallback = error instanceof CallFailed ? error.code : error instanceof AppError && isFallbackCode(error.code) ? error.code : 'unavailable';
      this.logger.warn(`The description at open for ${input.repo} ${input.branch} fell back (${code})`);
      return { fallback: code };
    }
  }

  /** A retry of the run-end listener reuses what was written, so it is never charged twice. */
  private async keptFor(branchId: string): Promise<OpenText | null> {
    try {
      const sealed = await this.redis.client.get(descriptionKey(branchId));
      if (!sealed) return null;
      const value = JSON.parse(this.sealer.openText(sealed, `pull-description:${branchId}`)) as { title?: unknown; body?: unknown; files?: FileWords[] };
      return typeof value.title === 'string' && typeof value.body === 'string' ? { title: value.title, body: value.body, ...(value.files ? { files: value.files } : {}) } : null;
    } catch {
      return null;
    }
  }

  private async keep(branchId: string, written: OpenText): Promise<void> {
    await this.redis.client
      .set(descriptionKey(branchId), this.sealer.seal(JSON.stringify(written), `pull-description:${branchId}`), 'EX', KEEP_SECONDS)
      .catch((error: unknown) => this.logger.warn(`A written description wasn't kept for a retry: ${String(error)}`));
  }

  /** A pull request opened: how its description was written is kept, and the copy for retries forgotten. */
  async opened(input: OpenedBody): Promise<void> {
    await this.records.setBodyBy({ mountId: input.mountId, number: input.number, source: input.source, userId: input.userId, runId: input.runId, body: input.body, files: input.files });
    await this.redis.client.del(descriptionKey(input.branchId)).catch(() => undefined);
  }

  // --- the call ------------------------------------------------------------------------------------

  private async call(input: {
    mode: 'open' | 'rewrite';
    workspaceId: string;
    userId: string;
    teamId: string | null;
    runId: string | null;
    mountId: string;
    number: number | null;
    prompt: Prompt;
    timeoutMs: number;
    json: boolean;
  }): Promise<{ text: string; model: AnswerModel; inputTokens: number; outputTokens: number; costCents: number | null }> {
    const model = await this.models.resolve(input.workspaceId, input.userId);
    await this.settleStale(input.workspaceId).catch((error: unknown) => this.logger.warn(`Stale rewrites in ${input.workspaceId}: ${String(error)}`));
    const now = new Date();
    const { worstCents, priced } = worstOf(model, input.prompt, now);
    const id = randomUUID();
    await this.hold({ ...input, id, model, worstCents, priced, now });
    let target: ModelTarget | null = model.target;
    let release: (() => Promise<void>) | null = null;
    if (model.cloud) {
      try {
        ({ target, release } = await this.models.mintCloud({ id, workspaceId: input.workspaceId, userId: input.userId }, model, worstCents));
      } catch (error) {
        await this.settle(id, { status: 'failed', chargeCents: 0, costCents: null, inputTokens: 0, outputTokens: 0 });
        throw error;
      }
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, input.timeoutMs);
    const reader = new ModelStreamReader(target!.api);
    let called = false;
    let refused = false;
    let failure: CallFailed | null = null;
    let text = '';
    try {
      const request = modelRequest(target!, input.prompt, DESCRIPTION_MAX_TOKENS, input.json ? { json: { name: 'pull_request', schema: OPEN_SCHEMA } } : {});
      called = true;
      const response = await postStream(request.url, request.headers, request.body, { signal: controller.signal, allowPrivate: model.allowPrivate, headersTimeoutMs: input.timeoutMs });
      if (response.status < 200 || response.status >= 300) {
        refused = true;
        failure = new CallFailed('model_error', describeRefusal(model.label, model.model.id, response.status, await response.text().catch(() => '')));
      } else {
        for await (const chunk of response.chunks) {
          for (const item of reader.push(chunk)) {
            if (item.type === 'error') failure ??= new CallFailed('model_error', `${model.label} stopped: ${item.message.split('\n')[0]!.slice(0, 300)}`);
            else text += item.text;
          }
          if (failure) break;
        }
      }
    } catch (error) {
      if (error instanceof ModelHttpError && !error.sent) called = false;
      failure ??= timedOut || (error instanceof ModelHttpError && error.code === 'timeout')
        ? new CallFailed('timeout', 'Rewrite with AI took too long. Try again.')
        : new CallFailed(model.cloud ? 'unavailable' : 'model_error', model.cloud ? "Otterflo Cloud's models can't be reached right now. Try again in a few minutes." : `${model.label} can't be reached right now. Try again in a few minutes.`);
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (release) await release().catch(() => undefined);
    }
    if (timedOut && !failure) failure = new CallFailed('timeout', 'Rewrite with AI took too long. Try again.');
    const usage = reader.usage;
    // A cut call is charged its worst case, as an answer's is.
    const charged = timedOut ? { chargeCents: worstCents, costCents: null } : chargeFor(model, { called, refused, usage, worstCents }, now);
    await this.settle(id, { status: failure ? 'failed' : 'finished', ...charged, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 });
    if (failure) {
      if (input.mode === 'open') throw failure;
      if (failure.code === 'timeout') throw new AppError('unavailable', failure.message, 504);
      throw new AppError('unavailable', failure.message, 503);
    }
    return { text, model, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, costCents: charged.costCents };
  }

  /**
   * Holds the worst case from the budgets and, on the included models, the included caps that
   * charge it, and records the call, as an answer is held.
   */
  private async hold(input: {
    id: string;
    mode: 'open' | 'rewrite';
    workspaceId: string;
    userId: string;
    teamId: string | null;
    runId: string | null;
    mountId: string;
    number: number | null;
    model: AnswerModel;
    worstCents: number;
    priced: boolean;
    now: Date;
  }): Promise<void> {
    await this.ledger.holdAnswer({
      answerId: input.id,
      workspaceId: input.workspaceId,
      userId: input.userId,
      parentId: null,
      model: input.model.model,
      month: monthOf(input.now),
      included: input.model.included,
      worstCents: input.worstCents,
      priced: input.priced,
      pullRequest: { teamId: input.teamId, mode: input.mode, runId: input.runId, mountId: input.mountId, number: input.number },
    });
  }

  /** Charges what the call used, lets go of its hold, and records its counts, once. */
  private async settle(id: string, outcome: { status: 'finished' | 'failed' | 'canceled'; chargeCents: number; costCents: number | null; inputTokens: number; outputTokens: number }): Promise<void> {
    try {
      await this.ledger.settleAnswer(id, outcome, 'pull_request_rewrites');
    } catch (error) {
      this.logger.warn(`Rewrite ${id} was not settled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Rewrites whose instance stopped while they ran: settled at their worst case after 10 minutes. */
  async settleStale(workspaceId: string): Promise<number> {
    return this.ledger.settleStaleAnswers(workspaceId, STALE_MINUTES, 'pull_request_rewrites');
  }

  /** The task it is for. What a chat is called isn't told, as at open: the answer goes to people who can't open the chat. */
  private async conversationOf(conversation: LinkedConversation | null): Promise<DescriptionInputs['conversation']> {
    if (!conversation?.view?.taskId) return null;
    return { kind: 'task', title: conversation.view.taskTitle ?? conversation.view.taskId, description: await this.records.taskDescription(conversation.workspaceId, conversation.view.taskId) };
  }
}

const OPEN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    body: { type: 'string' },
    files: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, what: { type: 'string' } }, required: ['path', 'what'], additionalProperties: false } },
  },
  required: ['title', 'body', 'files'],
  additionalProperties: false,
};

const FALLBACK_CODES: ReadonlySet<string> = new Set(['budget_spent', 'included_spent', 'model_unpriced', 'no_model', 'email_unverified', 'plan_limit', 'unavailable']);
const isFallbackCode = (code: string): code is OpenFallback => FALLBACK_CODES.has(code);

/** The call's worst case: the prompt's bytes ÷ 3 as input at the highest input price, and 2,048 output tokens at the highest output price. */
export function worstOf(model: AnswerModel, prompt: Prompt, at: Date): { worstCents: number; priced: boolean } {
  const rates = highestRates(model.model.provider, model.model.id, at, model.prices);
  if (!rates) return { worstCents: 0, priced: false };
  const input = Math.ceil(promptBytes(prompt) / BYTES_PER_TOKEN);
  return { worstCents: worstCaseCents(rates, 1, { inputTokens: input, outputTokens: DESCRIPTION_MAX_TOKENS }, 0), priced: true };
}

