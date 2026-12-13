// The OpenAI-compatible engine (contracts/product-api.md, "Dictation"): `POST /audio/transcriptions`,
// which OpenAI serves, and so do OpenAI-compatible providers (Groq, a self-hosted Whisper server)
// and Otterflo Cloud's model gateway. Framework-free.
import { firstLine, redactProviderText, chargeReportOf } from '../../../images/lib/interactions.js';
import type { RunModel } from '../../../runs/lib/run-types.js';
import type { AudioKind } from '../audio.js';
import { EngineError, type EngineHttp, isObject, multipartForm, readJson, refusalByStatus, secondsOf, sendOrFail, type TranscribeInput, type TranscribeResult, type TranscriptionEngine } from './engine.js';

/** Where a call goes, with which key (none for an OpenAI-compatible provider without one). */
export interface TranscriptionTarget {
  baseUrl: string;
  apiKey: string | null;
  model: string;
}

export interface TranscriptionRequest {
  url: string;
  headers: Record<string, string>;
  body: Buffer;
}

/**
 * The call's form: the audio as `file` (named `dictation.<ext>`, never what the person's browser
 * called it), the model, `response_format: json` (the one format every transcription model
 * answers) and, when one was picked, the language.
 */
export function transcriptionRequest(target: TranscriptionTarget, call: { audio: Uint8Array; kind: AudioKind; language: string | null }, boundary?: string): TranscriptionRequest {
  const form = multipartForm(
    [['model', target.model], ['response_format', 'json'], ...(call.language ? ([['language', call.language]] as const) : [])],
    { field: 'file', kind: call.kind, audio: call.audio },
    boundary,
  );
  return {
    url: `${target.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`,
    headers: {
      'content-type': form.contentType,
      accept: 'application/json',
      ...(target.apiKey ? { authorization: `Bearer ${target.apiKey}` } : {}),
    },
    body: form.body,
  };
}

/** A `200` answer: its text, and the audio's length when the provider counted it by duration (`usage.type: duration`). */
export function readTranscription(body: unknown): { text: string; seconds: number | null } {
  const answer = isObject(body) ? body : {};
  const text = typeof answer.text === 'string' ? answer.text.trim() : '';
  const usage = isObject(answer.usage) ? answer.usage : null;
  return { text, seconds: usage && usage.type === 'duration' ? secondsOf(usage.seconds) : null };
}

/** An error answer's code and message, from its text. */
function errorOf(text: string): { code: string | null; message: string | null } {
  try {
    const parsed = JSON.parse(text) as unknown;
    const error = isObject(parsed) && isObject(parsed.error) ? parsed.error : null;
    return {
      code: error && typeof error.code === 'string' ? error.code : null,
      message: error && typeof error.message === 'string' && error.message.trim() ? error.message.trim() : null,
    };
  } catch {
    return { code: null, message: null };
  }
}

/**
 * A refused call in plain words, with any key taken out (`keys`: the ones in use). Through Otterflo
 * Cloud, the gateway's own refusals (its plan, the call's limit, engines it can't reach) are said as
 * it says them, and none sends the recording to another engine: the gateway is the last.
 */
export function describeTranscriptionRefusal(label: string, status: number, text: string, options: { throughCloud: boolean; keys?: ReadonlyArray<string | null | undefined> }): EngineError {
  const { code, message } = errorOf(text);
  const said = message ? redactProviderText(firstLine(message), options.keys ?? []) : null;
  if (!options.throughCloud) return refusalByStatus(label, status, said);
  if (status === 503 && code === 'provider_unavailable') {
    return new EngineError('unavailable', 503, 'dictation_unavailable', said ?? "Otterflo Cloud's dictation is unavailable right now. Nothing was charged.", null, true);
  }
  if (status === 403 && (code === 'plan_limit' || code === 'run_budget')) {
    return new EngineError('refused', 403, 'plan_limit', said ?? "There isn't enough left in this plan to transcribe this recording right now. Nothing was charged.");
  }
  if (status === 401 || status === 403) return new EngineError('unavailable', 503, 'dictation_unavailable', "Otterflo Cloud didn't take this recording. Try again in a few minutes.");
  if (status === 503) return new EngineError('unavailable', 503, 'dictation_unavailable', said ?? "Otterflo Cloud's dictation can't be reached right now. Try again in a few minutes.");
  if (status === 413) return new EngineError('refused', 413, 'too_large', 'Otterflo Cloud said this recording is too large. Keep recordings under 10 minutes.');
  if (status === 429) return new EngineError('unavailable', 429, 'rate_limited', 'Otterflo Cloud is busy right now. Try again in a moment.');
  return new EngineError(status >= 500 ? 'unavailable' : 'refused', 502, 'transcription_failed', `Otterflo Cloud couldn't transcribe this recording${said ? `: ${said}` : '.'}`);
}

/**
 * An engine on an OpenAI-compatible `/audio/transcriptions`. `throughCloud`: Otterflo Cloud's
 * gateway, whose answers say what it charged (`x-otterflo-charged`), which the ledger charges.
 */
export function openAiCompatibleEngine(options: {
  provider: string;
  label: string;
  model: RunModel;
  baseUrl: string;
  apiKey: string | null;
  rate: number | null;
  throughCloud?: boolean;
}): TranscriptionEngine {
  const throughCloud = options.throughCloud === true;
  return {
    provider: options.provider,
    label: options.label,
    model: options.model,
    rate: options.rate,
    rateOf: () => options.rate,
    async transcribe(input: TranscribeInput, http: EngineHttp): Promise<TranscribeResult> {
      const request = transcriptionRequest({ baseUrl: options.baseUrl, apiKey: options.apiKey, model: options.model.id }, input);
      const answer = await sendOrFail(http, { method: 'POST', ...request }, options.label);
      const charged = throughCloud ? chargeReportOf(answer.headers) : null;
      if (answer.status < 200 || answer.status >= 300) {
        const refusal = describeTranscriptionRefusal(options.label, answer.status, await answer.read(64 * 1024).catch(() => ''), { throughCloud, keys: [options.apiKey] });
        throw new EngineError(refusal.failure, refusal.status, refusal.code, refusal.message, charged, refusal.cloudOff);
      }
      const read = readTranscription(await readJson(answer, options.label).catch((error: unknown) => {
        throw error instanceof EngineError ? new EngineError(error.failure, error.status, error.code, error.message, charged) : error;
      }));
      return { text: read.text, seconds: read.seconds, model: options.model, charged };
    },
  };
}
