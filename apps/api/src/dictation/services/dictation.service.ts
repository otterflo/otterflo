import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, invalid, rateLimited, unavailable } from '../../common/lib/errors.js';
import type { ChargeReport } from '../../images/lib/interactions.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import { ModelHttpError, postBody } from '../../search-answers/lib/model-http.js';
import { monthOf } from '../../spend/lib/budget-math.js';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { DictationEnginesDto, DictationInfoDto, DictationResultDto } from '../dto/dictation.dto.js';
import { audioKind, providerLanguage, wavSeconds } from '../lib/audio.js';
import { EngineError, type EngineHttp, type TranscribeInput } from '../lib/engines/engine.js';
import { DICTATION_LIMITS, dictationWorstCents, transcriptionCharge } from '../lib/transcription.js';
import { DictationEnginesService } from './dictation-engines.service.js';

/** At most this many recordings a minute for one person, counted in Redis. */
export const DICTATIONS_PER_MINUTE = 30;

/** Until a transcription's answer starts: ten minutes of audio take well under this. */
const TRANSCRIBE_TIMEOUT_MS = 180_000;

/** The most of an answer read: a transcript of ten minutes is a few KiB. */
const MAX_ANSWER_BYTES = 1024 * 1024;

/** A recording as the request carried it. */
export interface DictationForm {
  audio: Buffer | null;
  language: string | null;
  /** The recorder's own count of the recording's length, a hint (`secondsHint`). */
  seconds: number | null;
}

/**
 * At most DICTATIONS_PER_MINUTE recordings a minute for one person (contracts/product-api.md,
 * "Dictation"). It fails closed: while Redis can't count, recordings are refused.
 */
export async function limitDictationRate(redis: { incr(key: string): Promise<number>; expire(key: string, seconds: number): Promise<unknown> }, userId: string, now = new Date()): Promise<void> {
  const minute = Math.floor(now.getTime() / 60_000);
  const key = `otterflo:dictation:rate:${userId}:${minute}`;
  let count: number;
  try {
    count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 120);
  } catch {
    throw unavailable('Dictation is paused for a moment. Try again shortly.');
  }
  if (count > DICTATIONS_PER_MINUTE) throw rateLimited(`At most ${DICTATIONS_PER_MINUTE} recordings a minute. Wait a moment, then try again.`);
}

const tooLarge = (message: string) => new AppError('too_large', message, 413);
const canceled = () => new AppError('transcription_failed', 'The recording was canceled.', 499);

/**
 * Dictation (contracts/product-api.md, "Dictation"): whether a person's recordings can be
 * transcribed on the server, which engines the workspace has and picked, and transcribing one,
 * on the first engine that can, held and charged through the ledger at cost (contracts/spend.md,
 * "Dictation"). The audio is never stored or logged: it goes from the request to the provider and
 * is dropped; nor is the transcript.
 */
@Injectable()
export class DictationService {
  private readonly logger = new Logger(DictationService.name);

  constructor(
    private readonly engines: DictationEnginesService,
    private readonly providers: ModelProvidersService,
    private readonly ledger: LedgerService,
    private readonly access: WorkspaceAccessService,
    private readonly redis: RedisService,
  ) {}

  /** How calls go out: replaced by a fake provider in unit tests. */
  post: typeof postBody = postBody;
  /** How an engine waits between polls: replaced in unit tests. */
  sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(new ModelHttpError('aborted', 'The recording was canceled.', true));
      const timer = setTimeout(resolve, ms);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new ModelHttpError('aborted', 'The recording was canceled.', true));
      }, { once: true });
    });

  /** `server` when the workspace can transcribe this person's recordings now; null otherwise. Any member may ask. */
  async info(actor: Actor, workspaceId: string): Promise<DictationInfoDto> {
    await this.access.membership(actor, workspaceId);
    const choices = await this.engines.candidates(workspaceId, actor.userId).catch((error: unknown) => {
      this.logger.warn(`Dictation's engines for ${workspaceId} couldn't be found: ${String(error)}`);
      return [];
    });
    return { engine: choices.length ? 'server' : null, maxSeconds: DICTATION_LIMITS.maxSeconds, maxBytes: DICTATION_LIMITS.maxBytes };
  }

  /** The engines the workspace has, its pick, and what transcribes now (Settings › Models). Any member may look; never a key. */
  async listEngines(actor: Actor, workspaceId: string): Promise<DictationEnginesDto> {
    const membership = await this.access.membership(actor, workspaceId);
    const [configured, pick, choices] = await Promise.all([this.engines.configured(workspaceId), this.engines.pick(workspaceId), this.engines.candidates(workspaceId, actor.userId)]);
    const first = choices[0];
    return {
      engines: configured.map(({ id, provider, label, model, dollarsPerMinute }) => ({ id, provider, label, model, dollarsPerMinute })),
      pick: configured.some((engine) => engine.id === pick) ? pick : null,
      active: first ? { id: first.id, label: first.label, cloud: first.cloud } : null,
      canPick: membership.role === 'owner' || membership.role === 'admin',
    };
  }

  /** Picks the engine that transcribes first, or none for the first configured: owners and admins. */
  async pickEngine(actor: Actor, workspaceId: string, engine: string | null): Promise<DictationEnginesDto> {
    await this.access.requireAdmin(actor, workspaceId, 'pick the dictation engine');
    await this.engines.setPick(workspaceId, engine);
    return this.listEngines(actor, workspaceId);
  }

  /** Transcribes one recording. `signal` aborts when the person's request goes away. */
  async transcribe(actor: Actor, workspaceId: string, form: DictationForm, signal: AbortSignal): Promise<DictationResultDto> {
    await this.access.membership(actor, workspaceId);
    const audio = form.audio;
    if (!audio?.length) throw invalid('Send the recording as `audio`.');
    if (audio.length > DICTATION_LIMITS.maxBytes) throw tooLarge('This recording is larger than 25 MB. Keep recordings under 10 minutes.');
    const kind = audioKind(audio);
    if (!kind) throw invalid('Send the recording as WebM, Ogg, MP4 or WAV audio.');
    const language = providerLanguage(form.language);
    if (language === undefined) throw invalid('language is `auto` or a language tag, such as `en` or `pt-BR`.');
    const knownSeconds = kind === 'wav' ? wavSeconds(audio) : form.seconds;
    // A second over, for a recorder that stops a moment late.
    if (knownSeconds !== null && knownSeconds > DICTATION_LIMITS.maxSeconds + 1) throw tooLarge('This recording is longer than 10 minutes. Keep recordings under 10 minutes.');

    await limitDictationRate(this.redis.client, actor.userId);
    const choices = await this.engines.candidates(workspaceId, actor.userId);
    if (!choices.length) throw new AppError('dictation_unavailable', 'Nothing can transcribe recordings in this workspace right now. An owner or admin can add a speech provider or an OpenAI key in Settings › Models.', 503);
    if (choices.some((choice) => choice.cloud)) await this.providers.cloud.checkStart();

    const id = randomUUID();
    // Room for the dearest engine it may go to.
    const worstCents = Math.max(...choices.map((choice) => dictationWorstCents(choice.dollarsPerMinute)));
    await this.ledger.settleStaleAnswers(workspaceId, 15, 'dictations').catch((error: unknown) => this.logger.warn(`Stale dictations in ${workspaceId}: ${String(error)}`));
    await this.ledger.holdAnswer({
      answerId: id,
      workspaceId,
      userId: actor.userId,
      parentId: null,
      model: choices[0]!.model,
      month: monthOf(new Date()),
      included: false,
      worstCents,
      // As the engine expected to answer is: a fallback without a price is charged nothing.
      priced: choices[0]!.dollarsPerMinute !== null,
      dictation: true,
    });

    const controller = new AbortController();
    const hangUp = () => controller.abort();
    signal.addEventListener('abort', hangUp, { once: true });
    const http: EngineHttp = {
      send: async (request) => {
        const response = await this.post(request.url, request.headers, request.body, { signal: controller.signal, allowPrivate: this.engines.allowPrivate, headersTimeoutMs: TRANSCRIBE_TIMEOUT_MS, method: request.method });
        return {
          status: response.status,
          headers: response.headers ?? {},
          read: async (max = MAX_ANSWER_BYTES) => {
            let text = '';
            for await (const chunk of response.chunks) {
              text += chunk;
              if (text.length > max) throw new Error('the answer was too large');
            }
            return text;
          },
        };
      },
      wait: (ms) => this.sleep(ms, controller.signal),
    };
    const input: TranscribeInput = { audio, kind, language };
    // What the calls so far are charged: a provider may bill a call that failed after it went out.
    let chargeCents = 0;
    let costCents: number | null = 0;
    const add = (charge: { chargeCents: number; costCents: number | null }) => {
      chargeCents += charge.chargeCents;
      costCents = costCents === null || charge.costCents === null ? null : costCents + charge.costCents;
    };
    const reported = (charged: ChargeReport) => ({ chargeCents: charged.cents, costCents: charged.kind === 'used' ? charged.cents : null });

    try {
      for (const [index, choice] of choices.entries()) {
        if (signal.aborted) {
          await this.settle(id, 'canceled', chargeCents, costCents, 0, null);
          throw canceled();
        }
        let opened: Awaited<ReturnType<typeof choice.open>>;
        try {
          opened = await choice.open({ id, workspaceId, userId: actor.userId, worstCents });
        } catch (error) {
          if (index < choices.length - 1) continue;
          await this.settle(id, 'failed', chargeCents, costCents, 0, null);
          throw error;
        }
        const { engine } = opened;
        try {
          const result = await engine.transcribe(input, http);
          const rate = engine.rateOf(result.model);
          add(result.charged ? reported(result.charged) : transcriptionCharge(rate, { sent: true, refused: false, usageSeconds: result.seconds, knownSeconds }));
          // Without its length a recording costs what Otterflo knows of it, else its worst case: said in the log, so a field
          // a provider renames shows up before every bill does. Never the text.
          if (result.seconds === null && !result.charged && rate !== null) {
            this.logger.warn(`Dictation ${id}: ${result.model.provider}/${result.model.id}'s answer had no duration, so it is charged by ${knownSeconds === null ? 'its worst case' : "the recorder's count"}.`);
          }
          const seconds = result.seconds ?? knownSeconds ?? 0;
          await this.settle(id, 'finished', chargeCents, costCents, seconds, result.model);
          if (!result.text) throw new AppError('nothing_heard', 'Nothing was heard in this recording. Check the microphone in the menu, then try again.', 422);
          return { text: result.text, seconds: Math.round(seconds * 10) / 10 };
        } catch (error) {
          if (!(error instanceof EngineError)) throw error;
          const rate = engine.rate;
          add(error.charged ? reported(error.charged) : error.failure === 'cut' ? transcriptionCharge(rate, { sent: true, refused: false, usageSeconds: null, knownSeconds }) : { chargeCents: 0, costCents: 0 });
          if (error.cloudOff) this.engines.markCloudUnavailable();
          const tryNext = (error.failure === 'unreached' || error.failure === 'unavailable') && index < choices.length - 1 && !signal.aborted;
          if (tryNext) {
            this.logger.warn(`Dictation ${id}: ${choice.label} couldn't take it (${error.message}); trying the next engine.`);
            continue;
          }
          await this.settle(id, signal.aborted ? 'canceled' : 'failed', chargeCents, costCents, error.failure === 'cut' ? (knownSeconds ?? 0) : 0, null);
          if (signal.aborted) throw canceled();
          throw new AppError(error.code, error.message, error.status);
        } finally {
          await opened.release().catch((error: unknown) => this.logger.warn(`Dictation ${id}: its model token wasn't revoked: ${String(error)}`));
        }
      }
      // Every engine was passed over without an answer (each refused before the call went out).
      await this.settle(id, 'failed', chargeCents, costCents, 0, null);
      throw new AppError('dictation_unavailable', 'Nothing can transcribe recordings in this workspace right now. Try again in a few minutes.', 503);
    } finally {
      signal.removeEventListener('abort', hangUp);
      controller.abort();
    }
  }

  private async settle(id: string, status: 'finished' | 'failed' | 'canceled', chargeCents: number, costCents: number | null, seconds: number, model: RunModel | null): Promise<void> {
    try {
      await this.ledger.settleAnswer(id, { status, chargeCents, costCents, inputTokens: 0, outputTokens: 0, seconds, model }, 'dictations');
    } catch (error) {
      // Left holding: the next recording in the workspace settles it at its worst case.
      this.logger.error(`Dictation ${id} wasn't settled: ${String(error)}`);
    }
  }
}
