import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound, rateLimited, unavailable } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { type ResultKind, ScopeError } from '../../search/lib/scope.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { monthOf } from '../../spend/lib/budget-math.js';
import { type CallUsage, callCostCents, highestRates, ratesFor, webSearchDollars, worstCaseCents } from '../../spend/lib/model-rates.js';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { AskAnswerDto } from '../dto/search-answers.dto.js';
import { ANSWER_TIMEOUT_MS, ANSWERS_PER_MINUTE, type AnswerEventType, type AnswerFailure, answerFrame, NOTHING_FOUND, PING_MS } from '../lib/answer-events.js';
import { wordsOf } from '../lib/answer-query.js';
import { citationsOf, cleanAnswer, withoutMarkers } from '../lib/citations.js';
import { ModelHttpError, postStream } from '../lib/model-http.js';
import { describeRefusal, MAX_OUTPUT_TOKENS, modelRequest, ModelStreamReader, type ModelTarget, type StreamCounts } from '../lib/model-stream.js';
import { answerPrompt, promptBytes, type Prompt } from '../lib/prompt.js';
import { type AnswerModel, AnswerModelsService } from './answer-models.service.js';
import { type AnswerSource, AnswerSourcesService, promptSource, sourceView } from './answer-sources.service.js';
import { KeptAnswersService } from './kept-answers.service.js';

/** A prompt's input tokens are counted at most as its UTF-8 bytes divided by this, for its worst case. */
const BYTES_PER_TOKEN = 3;

/**
 * An answer's worst case in cents, and whether its model has a price (contracts/search.md, "Cost and
 * limits"). Its input counts at the input price: the API's own calls never ask the provider to write
 * its prompt cache, and use no web tools.
 */
export function worstCase(model: AnswerModel, prompt: Prompt, at: Date): { worstCents: number; priced: boolean } {
  const rates = highestRates(model.model.provider, model.model.id, at, model.prices);
  if (!rates) return { worstCents: 0, priced: false };
  const input = Math.ceil(promptBytes(prompt) / BYTES_PER_TOKEN);
  return { worstCents: worstCaseCents(rates, 1, { inputTokens: input, outputTokens: MAX_OUTPUT_TOKENS }, 0), priced: true };
}

/** What an answer that ran is charged (contracts/search.md, "Cost and limits"). */
export function chargeFor(
  model: AnswerModel,
  outcome: { called: boolean; refused: boolean; usage: CallUsage | null; worstCents: number },
  at: Date,
): { chargeCents: number; costCents: number | null } {
  // No call went out, or the provider refused it before any work: nothing to pay.
  if (!outcome.called || outcome.refused) return { chargeCents: 0, costCents: null };
  const rates = outcome.usage ? ratesFor(model.model.provider, model.model.id, outcome.usage.inputTokens, at, model.prices) : null;
  // Cut short, with no counts: its worst case, as the model proxy charges a call it couldn't count.
  if (!outcome.usage) return { chargeCents: outcome.worstCents, costCents: null };
  if (!rates) return { chargeCents: 0, costCents: null };
  const cost = callCostCents(rates, outcome.usage, webSearchDollars(model.model.provider));
  // Searches without a price (none should run: the call has no tools): its worst case, as the gateway counts one.
  if (cost === null) return { chargeCents: outcome.worstCents, costCents: null };
  return { chargeCents: cost, costCents: cost };
}

/**
 * Answers in Search (contracts/search.md, "Answers"): the sources the caller can open, the
 * workspace's fast model on its key, the worst case held from the budgets before the call, the
 * answer streamed as server-sent events, settled once it ends, and its words kept for a day for
 * follow-ups and Open as chat. Closing the stream cancels it.
 */
@Injectable()
export class SearchAnswersService {
  private readonly logger = new Logger(SearchAnswersService.name);

  constructor(
    private readonly access: WorkspaceAccessService,
    private readonly shareRoots: ShareRootsService,
    private readonly sources: AnswerSourcesService,
    private readonly models: AnswerModelsService,
    private readonly ledger: LedgerService,
    private readonly kept: KeptAnswersService,
    private readonly redis: RedisService,
  ) {}

  /** `POST /v1/workspaces/:id/search/answers`. Refusals throw before anything is written; then it streams. */
  async ask(actor: Actor, workspaceId: string, input: AskAnswerDto, req: Request, res: Response): Promise<void> {
    const { workspace } = await this.access.membership(actor, workspaceId);
    const question = input.q.normalize('NFC').trim();
    if (!wordsOf(question).length) throw invalid('Ask with at least one word: letters or digits.');
    await this.limitRate(actor.userId);

    let team: { rootId: string; name: string } | null = null;
    if (input.team) {
      const found = (await this.shareRoots.teams(workspaceId)).find((candidate) => candidate.id === input.team);
      if (!found) throw notFound('Team not found.');
      team = { rootId: found.rootId, name: found.name };
    }
    const owner = { workspaceId, userId: actor.userId };
    const thread = input.parentId ? await this.kept.thread(input.parentId, owner) : [];
    if (thread === null) throw notFound('This answer is no longer kept. Ask again.');

    // Every refusal comes before the stream: the model, then the sources, then the money.
    const model = await this.models.resolve(workspaceId, actor.userId);
    await this.ledger.settleStaleAnswers(workspaceId).catch((error: unknown) => this.logger.warn(`Stale answers in ${workspaceId}: ${String(error)}`));
    let sources: AnswerSource[];
    try {
      sources = await this.sources.find({
        workspaceId,
        slug: workspace.slug,
        userId: actor.userId,
        question,
        earlier: [...thread].reverse().map((turn) => turn.question),
        kinds: input.kind ? (input.kind.split(',') as ResultKind[]) : undefined,
        team,
      });
    } catch (error) {
      if (error instanceof ScopeError) throw forbidden(error.message);
      throw error;
    }

    const stream = new AnswerStream(req, res);
    if (!sources.length) {
      stream.open();
      stream.send('answer.none', { message: NOTHING_FOUND });
      stream.close();
      return;
    }

    const now = new Date();
    const prompt = answerPrompt({
      workspaceName: workspace.name,
      question,
      sources: sources.map(promptSource),
      thread: thread.map((turn) => ({ question: turn.question, answer: withoutMarkers(turn.text) })),
      today: now,
    });
    const { worstCents, priced } = worstCase(model, prompt, now);
    const answerId = randomUUID();
    const parentId = thread.at(-1)?.id ?? null;
    await this.ledger.holdAnswer({ answerId, workspaceId, userId: actor.userId, parentId, model: model.model, month: monthOf(now), included: model.included, worstCents, priced });

    let target: ModelTarget | null = model.target;
    let release: (() => Promise<void>) | null = null;
    if (model.cloud) {
      try {
        ({ target, release } = await this.models.mintCloud({ id: answerId, workspaceId, userId: actor.userId }, model, worstCents));
      } catch (error) {
        await this.settle(answerId, 'failed', { chargeCents: 0, costCents: null }, null);
        throw error;
      }
    }

    try {
      await this.answer({ answerId, parentId, workspaceId, userId: actor.userId, question, model, target: target!, prompt, sources, worstCents, stream, now });
    } finally {
      if (release) await release().catch((error: unknown) => this.logger.warn(`Answer ${answerId}: its model token wasn't revoked: ${String(error)}`));
    }
  }

  /** The call, streamed to the caller; then the answer is settled, and kept when it finished. */
  private async answer(input: {
    answerId: string;
    parentId: string | null;
    workspaceId: string;
    userId: string;
    question: string;
    model: AnswerModel;
    target: ModelTarget;
    prompt: Prompt;
    sources: AnswerSource[];
    worstCents: number;
    stream: AnswerStream;
    now: Date;
  }): Promise<void> {
    const { answerId, model, stream } = input;
    const controller = new AbortController();
    let failure: { code: AnswerFailure; message: string } | null = null;
    let called = false;
    let refused = false;
    let text = '';
    const reader = new ModelStreamReader(input.target.api);
    const timer = setTimeout(() => {
      failure ??= { code: 'timeout', message: 'The answer took too long. Ask again.' };
      controller.abort();
    }, ANSWER_TIMEOUT_MS);
    stream.onCancel(() => controller.abort());

    if (stream.canceled) {
      clearTimeout(timer);
      await this.settle(answerId, 'canceled', { chargeCents: 0, costCents: null }, null);
      return;
    }
    stream.open();
    stream.send('answer.started', { answerId, parentId: input.parentId, model: model.model, sources: input.sources.map(sourceView) });

    try {
      const request = modelRequest(input.target, input.prompt);
      // From here the call may reach the provider: cut short, it is charged its worst case.
      called = true;
      const response = await postStream(request.url, request.headers, request.body, { signal: controller.signal, allowPrivate: model.allowPrivate });
      if (response.status < 200 || response.status >= 300) {
        refused = true;
        failure = { code: 'model_error', message: describeRefusal(model.label, model.model.id, response.status, await response.text()) };
      } else {
        for await (const chunk of response.chunks) {
          for (const item of reader.push(chunk)) {
            if (item.type === 'error') {
              failure ??= { code: 'model_error', message: `${model.label} stopped: ${item.message.split('\n')[0]!.slice(0, 300)}` };
              continue;
            }
            text += item.text;
            stream.send('answer.delta', { text: item.text });
          }
          if (failure) break;
        }
      }
    } catch (error) {
      if (error instanceof ModelHttpError && !error.sent) called = false;
      if (!stream.canceled && !failure) {
        failure =
          error instanceof ModelHttpError && error.code === 'private_address'
            ? { code: 'model_error', message: error.message }
            : error instanceof ModelHttpError && error.code === 'timeout'
              ? { code: 'timeout', message: 'The answer took too long. Ask again.' }
              : { code: model.cloud ? 'unavailable' : 'model_error', message: model.cloud ? "Otterflo Cloud's models can't be reached right now. Ask again in a few minutes." : `${model.label} can't be reached right now. Ask again in a few minutes.` };
      }
    } finally {
      clearTimeout(timer);
      // Whatever happened, the connection to the provider closes now.
      controller.abort();
    }

    const usage = reader.usage;
    const charged = chargeFor(model, { called, refused, usage, worstCents: input.worstCents }, input.now);
    const status = stream.canceled ? 'canceled' : failure || !text.trim() ? 'failed' : 'finished';
    await this.settle(answerId, status, charged, usage);

    if (status === 'canceled') return stream.close();
    if (status === 'failed') {
      stream.send('answer.failed', { answerId, ...(failure ?? { code: 'model_error', message: `${model.label} answered nothing. Ask again.` }) });
      return stream.close();
    }
    const count = input.sources.length;
    const clean = cleanAnswer(text, count);
    await this.kept.keep({
      id: answerId,
      workspaceId: input.workspaceId,
      userId: input.userId,
      parentId: input.parentId,
      question: input.question,
      text: clean,
      model: model.model,
      sources: input.sources,
      createdAt: input.now.toISOString(),
    });
    stream.send('answer.completed', {
      answerId,
      text: clean,
      citations: citationsOf(clean, count),
      usage: { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, costCents: charged.costCents === null ? null : Math.round(charged.costCents * 100) / 100 },
    });
    stream.close();
  }

  private async settle(answerId: string, status: 'finished' | 'failed' | 'canceled', charged: { chargeCents: number; costCents: number | null }, usage: StreamCounts | null): Promise<void> {
    try {
      await this.ledger.settleAnswer(answerId, { status, ...charged, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 });
    } catch (error) {
      // Left unsettled, the next answer in the workspace settles it at its worst case.
      this.logger.warn(`Answer ${answerId} was not settled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async limitRate(userId: string): Promise<void> {
    await limitAnswerRate(this.redis.client, userId);
  }
}

/** What an answer refused while its rate can't be counted says: results still show (contracts/search.md, "Cost and limits"). */
export const ANSWERS_PAUSED = 'Answers are paused for a moment. Your results are below; try asking again shortly.';

/**
 * At most ANSWERS_PER_MINUTE answers a minute for one person, counted in Redis (contracts/search.md,
 * "Cost and limits"). It fails closed: while Redis can't count, every answer is refused (`503`), so
 * nobody asks past the limit, and results work as always.
 */
export async function limitAnswerRate(redis: { incr(key: string): Promise<number>; expire(key: string, seconds: number): Promise<unknown> }, userId: string, now = new Date()): Promise<void> {
  const minute = Math.floor(now.getTime() / 60_000);
  const key = `otterflo:search-answers:rate:${userId}:${minute}`;
  let count: number;
  try {
    count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 120);
  } catch {
    throw unavailable(ANSWERS_PAUSED);
  }
  if (count > ANSWERS_PER_MINUTE) throw rateLimited('Too many answers at once. Wait a minute, then ask again.');
}

/**
 * The response as a stream of answer events: opened once, a ping every 15 seconds, closed once.
 * The caller going away (Esc, a new query) cancels: `canceled` turns true and `onCancel` runs.
 */
class AnswerStream {
  private opened = false;
  private ended = false;
  private ping: NodeJS.Timeout | null = null;
  private cancelHandlers: Array<() => void> = [];
  canceled = false;

  constructor(
    req: Request,
    private readonly res: Response,
  ) {
    const gone = () => {
      if (this.ended || this.canceled) return;
      this.canceled = true;
      for (const handler of this.cancelHandlers) handler();
    };
    // The response closes before it ends only when the caller went away. (A request's own `close`
    // means its body was read, not that the caller left.)
    res.on('close', gone);
    if (res.destroyed || req.socket?.destroyed) this.canceled = true;
  }

  onCancel(handler: () => void): void {
    if (this.canceled) handler();
    else this.cancelHandlers.push(handler);
  }

  open(): void {
    if (this.opened || this.ended) return;
    this.opened = true;
    this.res.status(200);
    this.res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    this.res.setHeader('Cache-Control', 'no-cache, no-transform');
    this.res.setHeader('Connection', 'keep-alive');
    // nginx: pass events through as they come.
    this.res.setHeader('X-Accel-Buffering', 'no');
    this.res.flushHeaders();
    this.res.write(': answering\n\n');
    this.ping = setInterval(() => {
      if (!this.ended && !this.canceled) this.res.write(': ping\n\n');
    }, PING_MS);
  }

  send(event: AnswerEventType, data: Record<string, unknown>): void {
    if (!this.opened || this.ended || this.canceled) return;
    this.res.write(answerFrame(event, data));
  }

  close(): void {
    if (this.ended) return;
    this.ended = true;
    if (this.ping) clearInterval(this.ping);
    if (!this.res.writableEnded) this.res.end();
  }
}
