// What transcribes a dictated recording (contracts/product-api.md, "Dictation"): one small
// interface every speech engine implements, an OpenAI-compatible endpoint (OpenAI, Groq, a
// self-hosted Whisper server, Otterflo Cloud's gateway), Deepgram, AssemblyAI and ElevenLabs alike.
// An engine gets the audio and the language and answers the text and the audio's length, which
// the ledger charges by. It reaches its provider only through `EngineHttp`, so the API's address
// checks apply and the unit tests use fakes. The audio passes through and is kept nowhere.
// Framework-free.
import { randomBytes } from 'node:crypto';
import type { ChargeReport } from '../../../images/lib/interactions.js';
import { ModelHttpError } from '../../../search-answers/lib/model-http.js';
import type { RunModel } from '../../../runs/lib/run-types.js';
import { AUDIO_FILES, type AudioKind } from '../audio.js';

/** A recording to transcribe. */
export interface TranscribeInput {
  audio: Uint8Array;
  kind: AudioKind;
  /** ISO-639-1 (`providerLanguage`), or null: the engine finds the language itself. */
  language: string | null;
}

/** A transcript, and what the ledger needs to charge it. */
export interface TranscribeResult {
  text: string;
  /** The audio's length as the provider counted it; null when its answer didn't say. */
  seconds: number | null;
  /** The model that answered (an engine may fall back to another of its own). */
  model: RunModel;
  /** What Otterflo Cloud's gateway said it charged; null from any other provider. */
  charged: ChargeReport | null;
}

/** One request an engine makes. */
export interface EngineRequest {
  method: 'POST' | 'GET' | 'DELETE';
  url: string;
  headers: Record<string, string>;
  body: Buffer | string | null;
}

/** Its answer: the status, the headers (names in lower case), and the body, read up to `max` bytes. */
export interface EngineAnswer {
  status: number;
  headers: Readonly<Record<string, string>>;
  read(max?: number): Promise<string>;
}

/** How engines reach their providers: the API's HTTP client, with its address checks; a fake in tests. */
export interface EngineHttp {
  send(request: EngineRequest): Promise<EngineAnswer>;
  /** Waits, for an engine that polls (AssemblyAI); stops when the call is canceled. */
  wait(ms: number): Promise<void>;
}

/**
 * How a call failed, which decides what happens next:
 * - `unreached`: it never reached the provider (no connection was made). The next engine may try.
 * - `unavailable`: the provider answered that it can't now (5xx, 429), or refused the key (401,
 *   403). The next engine may try.
 * - `refused`: the provider refused this recording (a 4xx about the audio). No engine tries again.
 * - `cut`: it went out but no answer came back that could be read (a timeout, the person gone). It
 *   counts, and no engine tries again.
 */
export type EngineFailure = 'unreached' | 'unavailable' | 'refused' | 'cut';

/** The API's answer for a failed call, in plain words, with keys taken out. */
export type EngineErrorCode = 'transcription_failed' | 'too_large' | 'rate_limited' | 'plan_limit' | 'dictation_unavailable';

export class EngineError extends Error {
  constructor(
    readonly failure: EngineFailure,
    readonly status: number,
    readonly code: EngineErrorCode,
    message: string,
    /** What Otterflo Cloud's gateway said it charged for the failed call. */
    readonly charged: ChargeReport | null = null,
    /** Otterflo Cloud said its dictation isn't set up, or can't serve now: server dictation goes away for a while. */
    readonly cloudOff = false,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

/** One speech engine. */
export interface TranscriptionEngine {
  /** The provider's kind: `openai`, `openai-compatible`, `deepgram`, `assemblyai`, `elevenlabs`, or `cloud`. */
  readonly provider: string;
  /** Who answers, in messages: "OpenAI", "Deepgram", the provider's own name. */
  readonly label: string;
  /** The model it asks for first. */
  readonly model: RunModel;
  /**
   * The dearest of its models' prices, US dollars a minute of audio, for the recording's worst case;
   * null when it has no price.
   */
  readonly rate: number | null;
  /** The price of the model that answered, US dollars a minute; null when it has none. */
  rateOf(model: RunModel): number | null;
  /** One recording, whole. Throws an `EngineError` when it fails. */
  transcribe(input: TranscribeInput, http: EngineHttp): Promise<TranscribeResult>;
  /**
   * Live transcription as the person talks, for a later build: an engine that can stream will
   * implement it. None does yet, and the API never calls it.
   */
  stream?(input: { language: string | null; chunks: AsyncIterable<Uint8Array> }, http: EngineHttp): AsyncIterable<{ text: string; final: boolean }>;
}

/** Sends `request`, turning a failure to connect into `unreached` and any other into `cut`. */
export async function sendOrFail(http: EngineHttp, request: EngineRequest, label: string): Promise<EngineAnswer> {
  try {
    return await http.send(request);
  } catch (error) {
    if (error instanceof ModelHttpError && !error.sent) {
      const message = error.code === 'private_address' ? error.message : `${label} can't be reached right now. Try again in a few minutes.`;
      throw new EngineError('unreached', 502, 'transcription_failed', message);
    }
    if (error instanceof ModelHttpError && error.code === 'timeout') throw new EngineError('cut', 502, 'transcription_failed', `${label} took too long to transcribe this recording. Try again.`);
    if (error instanceof ModelHttpError && error.code === 'aborted') throw new EngineError('cut', 499, 'transcription_failed', 'The recording was canceled.');
    throw new EngineError('cut', 502, 'transcription_failed', `${label}'s answer couldn't be read. Try again.`);
  }
}

/** An answer's body as JSON; an unreadable one is a call cut short. */
export async function readJson(answer: EngineAnswer, label: string, max = 1024 * 1024): Promise<unknown> {
  try {
    return JSON.parse(await answer.read(max)) as unknown;
  } catch {
    throw new EngineError('cut', 502, 'transcription_failed', `${label}'s answer couldn't be read. Try again.`);
  }
}

/** A multipart form of text fields and one file, for engines that take one. */
export function multipartForm(fields: ReadonlyArray<readonly [string, string]>, file: { field: string; kind: AudioKind; audio: Uint8Array }, boundary = `otterflo-${randomBytes(12).toString('hex')}`): { contentType: string; body: Buffer } {
  const media = AUDIO_FILES[file.kind];
  const field = (name: string, value: string) => Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="${file.field}"; filename="dictation.${media.extension}"\r\ncontent-type: ${media.mediaType}\r\n\r\n`),
    file.audio,
    Buffer.from('\r\n'),
    ...fields.map(([name, value]) => field(name, value)),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
  return { contentType: `multipart/form-data; boundary=${boundary}`, body };
}

export const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** A length in seconds a provider gave, or null. */
export const secondsOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

/**
 * A provider's refusal by its status: the key (401, 403), a busy or broken provider (429, 5xx) are
 * `unavailable`, for the next engine to try; a too-large recording and any other 4xx are `refused`.
 * `said` is the provider's words with keys taken out, or null. A refused key is said in fixed words:
 * the provider's may name the key or the account.
 */
export function refusalByStatus(label: string, status: number, said: string | null): EngineError {
  if (status === 401 || status === 403) {
    return new EngineError('unavailable', 502, 'transcription_failed', `${label} refused the workspace's key. An owner or admin can check it in Settings › Models.`);
  }
  if (status === 429) return new EngineError('unavailable', 429, 'rate_limited', `${label} is busy right now. Try again in a moment.`);
  if (status >= 500) return new EngineError('unavailable', 502, 'transcription_failed', `${label} couldn't transcribe this recording right now${said ? `: ${said}` : '.'} Try again in a few minutes.`);
  if (status === 413) return new EngineError('refused', 413, 'too_large', `${label} said this recording is too large. Keep recordings under 10 minutes.`);
  return new EngineError('refused', 502, 'transcription_failed', `${label} couldn't transcribe this recording${said ? `: ${said}` : '.'}`);
}
