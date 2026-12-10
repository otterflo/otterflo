// One transcription call (contracts/product-api.md, "Dictation"): OpenAI's
// `POST /audio/transcriptions`, which OpenAI-compatible providers and Otterflo Cloud's model
// gateway serve the same way; the form it is sent, its answer read, and its refusals in plain
// words with any key taken out. The audio goes in the form and nowhere else: nothing here keeps it.
// Framework-free.
import { randomBytes } from 'node:crypto';
import { firstLine, redactProviderText } from '../../images/lib/interactions.js';
import { AUDIO_FILES, type AudioKind } from './audio.js';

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
export function transcriptionRequest(target: TranscriptionTarget, call: { audio: Uint8Array; kind: AudioKind; language: string | null }, boundary = `otterflo-${randomBytes(12).toString('hex')}`): TranscriptionRequest {
  const file = AUDIO_FILES[call.kind];
  const field = (name: string, value: string) => Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="dictation.${file.extension}"\r\ncontent-type: ${file.mediaType}\r\n\r\n`),
    call.audio,
    Buffer.from('\r\n'),
    field('model', target.model),
    field('response_format', 'json'),
    ...(call.language ? [field('language', call.language)] : []),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
  return {
    url: `${target.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`,
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      accept: 'application/json',
      ...(target.apiKey ? { authorization: `Bearer ${target.apiKey}` } : {}),
    },
    body,
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** A `200` answer: its text, and the audio's length when the provider counted it by duration (`usage.type: duration`). */
export function readTranscription(body: unknown): { text: string; seconds: number | null } {
  const answer = isObject(body) ? body : {};
  const text = typeof answer.text === 'string' ? answer.text.trim() : '';
  const usage = isObject(answer.usage) ? answer.usage : null;
  const seconds = usage && usage.type === 'duration' && typeof usage.seconds === 'number' && Number.isFinite(usage.seconds) && usage.seconds >= 0 ? usage.seconds : null;
  return { text, seconds };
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

/** How the API answers a refused transcription. */
export interface TranscriptionRefusal {
  status: number;
  code: 'transcription_failed' | 'too_large' | 'rate_limited' | 'plan_limit' | 'dictation_unavailable';
  message: string;
  /** Otterflo Cloud said its dictation isn't set up, or its key was refused: server dictation goes away for a while. */
  cloudUnavailable?: boolean;
}

/**
 * A refused call in plain words, with any key taken out (`keys`: the ones in use). `label` names who
 * answered ("OpenAI", the provider's own name, "Otterflo Cloud"); through the cloud, the gateway's
 * own refusals (its plan, the call's limit, a provider it can't reach) are said as it says them.
 */
export function describeTranscriptionRefusal(label: string, status: number, text: string, options: { throughCloud: boolean; keys?: ReadonlyArray<string | null | undefined> }): TranscriptionRefusal {
  const { code, message } = errorOf(text);
  const said = message ? redactProviderText(firstLine(message), options.keys ?? []) : null;
  if (options.throughCloud) {
    if (status === 503 && code === 'provider_unavailable') {
      return { status: 503, code: 'dictation_unavailable', message: said ?? "Otterflo Cloud's dictation is unavailable right now. Nothing was charged.", cloudUnavailable: true };
    }
    if (status === 403 && (code === 'plan_limit' || code === 'run_budget')) {
      return { status: 403, code: 'plan_limit', message: said ?? "There isn't enough left in this plan to transcribe this recording right now. Nothing was charged." };
    }
    if (status === 401 || status === 403) return { status: 503, code: 'dictation_unavailable', message: "Otterflo Cloud didn't take this recording. Try again in a few minutes." };
    if (status === 503) return { status: 503, code: 'dictation_unavailable', message: said ?? "Otterflo Cloud's dictation can't be reached right now. Try again in a few minutes." };
  } else if (status === 401 || status === 403) {
    // The workspace's own key, refused: its words may name the key or the account, so fixed words.
    return { status: 502, code: 'transcription_failed', message: `${label} refused the workspace's key. An owner or admin can check it in Settings › Models.` };
  }
  if (status === 413) return { status: 413, code: 'too_large', message: `${label} said this recording is too large. Keep recordings under 10 minutes.` };
  if (status === 429) return { status: 429, code: 'rate_limited', message: `${label} is busy right now. Try again in a moment.` };
  return { status: 502, code: 'transcription_failed', message: `${label} couldn't transcribe this recording${said ? `: ${said}` : '.'}` };
}
