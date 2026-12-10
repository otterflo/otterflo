import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, invalid, rateLimited, unavailable } from '../../common/lib/errors.js';
import { chargeReportOf, type ChargeReport, EDGE_FAILURES } from '../../images/lib/interactions.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { ModelHttpError, postBody, type StreamedResponse } from '../../search-answers/lib/model-http.js';
import { monthOf } from '../../spend/lib/budget-math.js';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { DictationInfoDto, DictationResultDto } from '../dto/dictation.dto.js';
import { audioKind, providerLanguage, wavSeconds } from '../lib/audio.js';
import { describeTranscriptionRefusal, readTranscription, transcriptionRequest, type TranscriptionTarget } from '../lib/transcribe-call.js';
import { DICTATION_LIMITS, dictationWorstCents, transcriptionCharge } from '../lib/transcription.js';
import { type DictationEngine, DictationEnginesService } from './dictation-engines.service.js';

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

async function readAll(response: StreamedResponse, max: number): Promise<string> {
  let text = '';
  for await (const chunk of response.chunks) {
    text += chunk;
    if (text.length > max) throw new Error('the answer was too large');
  }
  return text;
}

const tooLarge = (message: string) => new AppError('too_large', message, 413);

/**
 * Dictation (contracts/product-api.md, "Dictation"): whether a person's recordings can be
 * transcribed on the server, and transcribing one, on the workspace's own OpenAI (or
 * OpenAI-compatible) key or Otterflo Cloud's transcription model, held and charged through the
 * ledger at cost (contracts/spend.md, "Dictation"). The audio is never stored or logged: it goes
 * from the request to the provider and is dropped; nor is the transcript.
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

  /** `server` when the workspace can transcribe this person's recordings now; null otherwise. Any member may ask. */
  async info(actor: Actor, workspaceId: string): Promise<DictationInfoDto> {
    await this.access.membership(actor, workspaceId);
    const engine = await this.engines.engineFor(workspaceId, actor.userId).catch((error: unknown) => {
      this.logger.warn(`Dictation's engine for ${workspaceId} couldn't be found: ${String(error)}`);
      return null;
    });
    return { engine: engine ? 'server' : null, maxSeconds: DICTATION_LIMITS.maxSeconds, maxBytes: DICTATION_LIMITS.maxBytes };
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
    const engine = await this.engines.engineFor(workspaceId, actor.userId);
    if (!engine) throw new AppError('dictation_unavailable', "Nothing can transcribe recordings in this workspace right now. An owner or admin can add an OpenAI key in Settings › Models.", 503);
    if (engine.kind === 'cloud') await this.providers.cloud.checkStart();

    const id = randomUUID();
    const worstCents = dictationWorstCents(engine.rate);
    await this.ledger.settleStaleAnswers(workspaceId, 15, 'dictations').catch((error: unknown) => this.logger.warn(`Stale dictations in ${workspaceId}: ${String(error)}`));
    await this.ledger.holdAnswer({
      answerId: id,
      workspaceId,
      userId: actor.userId,
      parentId: null,
      model: engine.model,
      month: monthOf(new Date()),
      included: false,
      worstCents,
      priced: engine.rate !== null,
      dictation: true,
    });

    let target: TranscriptionTarget;
    let release: () => Promise<void> = async () => undefined;
    try {
      if (engine.kind === 'cloud') {
        const token = await this.providers.cloud.forTranscription({ id, workspaceId, userId: actor.userId }, engine.model.id, worstCents);
        target = { baseUrl: token.baseUrl, apiKey: token.apiKey, model: engine.model.id };
        release = () => this.providers.cloud.revokeToken(token.tokenId);
      } else {
        target = { baseUrl: engine.baseUrl, apiKey: engine.apiKey, model: engine.model.id };
      }
    } catch (error) {
      await this.settle(id, 'failed', { chargeCents: 0, costCents: null }, 0);
      throw error;
    }

    try {
      return await this.call(id, engine, target, { audio, kind, language, knownSeconds }, signal, worstCents);
    } finally {
      await release().catch((error: unknown) => this.logger.warn(`Dictation ${id}: its model token wasn't revoked: ${String(error)}`));
    }
  }

  /** The call itself, its charge settled whatever happens, and its answer or refusal. */
  private async call(
    id: string,
    engine: DictationEngine,
    target: TranscriptionTarget,
    recording: { audio: Buffer; kind: NonNullable<ReturnType<typeof audioKind>>; language: string | null; knownSeconds: number | null },
    signal: AbortSignal,
    worstCents: number,
  ): Promise<DictationResultDto> {
    const throughCloud = engine.kind === 'cloud';
    const request = transcriptionRequest(target, recording);
    const controller = new AbortController();
    const hangUp = () => controller.abort();
    if (signal.aborted) {
      await this.settle(id, 'canceled', { chargeCents: 0, costCents: null }, 0);
      throw new AppError('transcription_failed', 'The recording was canceled.', 499);
    }
    signal.addEventListener('abort', hangUp, { once: true });
    // What the gateway said it charged, once its answer said it.
    let report: ChargeReport | null = null;
    const reported = (charged: ChargeReport) => ({ chargeCents: charged.cents, costCents: charged.kind === 'used' ? charged.cents : null });
    const estimate = () => transcriptionCharge(engine.rate, { sent: true, refused: false, usageSeconds: null, knownSeconds: recording.knownSeconds });
    try {
      const response = await this.post(request.url, request.headers, request.body, { signal: controller.signal, allowPrivate: this.engines.allowPrivate, headersTimeoutMs: TRANSCRIBE_TIMEOUT_MS });
      report = throughCloud ? chargeReportOf(response.headers) : null;
      if (response.status < 200 || response.status >= 300) {
        const text = await response.text();
        // Refused: nothing, unless the gateway charged it; through the cloud with no word of it, an edge's failure may have
        // cut a call the provider finishes, so it counts as the gateway counts it, at its worst case.
        const charge = report ? reported(report) : throughCloud && EDGE_FAILURES.has(response.status) ? { chargeCents: worstCents, costCents: null } : { chargeCents: 0, costCents: null };
        await this.settle(id, 'failed', charge, 0);
        const refusal = describeTranscriptionRefusal(engine.label, response.status, text, { throughCloud, keys: [target.apiKey] });
        if (refusal.cloudUnavailable) this.engines.markCloudUnavailable();
        throw new AppError(refusal.code, refusal.message, refusal.status);
      }
      const answer = readTranscription(JSON.parse(await readAll(response, MAX_ANSWER_BYTES)) as unknown);
      const charge = report ? reported(report) : transcriptionCharge(engine.rate, { sent: true, refused: false, usageSeconds: answer.seconds, knownSeconds: recording.knownSeconds });
      // Without its usage a recording costs what Otterflo knows of its length, else its worst case: said in the log, so a
      // field a provider renames shows up before every bill does. Never the text.
      if (answer.seconds === null && (!report || report.kind === 'worst') && engine.rate !== null) {
        this.logger.warn(`Dictation ${id}: ${engine.model.id}'s answer had no duration, so it is charged $${(charge.chargeCents / 100).toFixed(4)}.`);
      }
      const seconds = answer.seconds ?? recording.knownSeconds ?? 0;
      await this.settle(id, 'finished', charge, seconds);
      if (!answer.text) throw new AppError('nothing_heard', 'Nothing was heard in this recording. Check the microphone in the menu, then try again.', 422);
      return { text: answer.text, seconds: Math.round(seconds * 10) / 10 };
    } catch (error) {
      if (error instanceof AppError) throw error;
      const canceled = signal.aborted;
      // Never connected: the provider never saw it, so it costs nothing.
      if (error instanceof ModelHttpError && !error.sent) {
        await this.settle(id, canceled ? 'canceled' : 'failed', { chargeCents: 0, costCents: null }, 0);
        if (error.code === 'private_address') throw new AppError('transcription_failed', error.message, 502);
        throw new AppError('transcription_failed', `${engine.label} can't be reached right now. Try again in a few minutes.`, 502);
      }
      // It went out: the provider finishes a call that isn't streamed, so it counts, as the gateway said, else by its length.
      await this.settle(id, canceled ? 'canceled' : 'failed', report ? reported(report) : estimate(), recording.knownSeconds ?? 0);
      if (canceled) throw new AppError('transcription_failed', 'The recording was canceled.', 499);
      const timedOut = error instanceof ModelHttpError && error.code === 'timeout';
      throw new AppError('transcription_failed', timedOut ? `${engine.label} took too long to transcribe this recording. Try again.` : `${engine.label}'s answer couldn't be read. Try again.`, 502);
    } finally {
      signal.removeEventListener('abort', hangUp);
      controller.abort();
    }
  }

  private async settle(id: string, status: 'finished' | 'failed' | 'canceled', charge: { chargeCents: number; costCents: number | null }, seconds: number): Promise<void> {
    try {
      await this.ledger.settleAnswer(id, { status, chargeCents: charge.chargeCents, costCents: charge.costCents, inputTokens: 0, outputTokens: 0, seconds }, 'dictations');
    } catch (error) {
      // Left holding: the next recording in the workspace settles it at its worst case.
      this.logger.error(`Dictation ${id} wasn't settled: ${String(error)}`);
    }
  }
}
