// Deepgram (contracts/product-api.md, "Dictation"): pre-recorded transcription with Nova-3, the
// recording sent as it is (`POST /v1/listen`, its own media type), the language picked or, on
// Auto, detected (`detect_language`). Framework-free.
import { firstLine, redactProviderText } from '../../../images/lib/interactions.js';
import { AUDIO_FILES } from '../audio.js';
import { transcriptionRate } from '../transcription.js';
import { type EngineHttp, isObject, readJson, refusalByStatus, secondsOf, sendOrFail, type TranscribeInput, type TranscribeResult, type TranscriptionEngine } from './engine.js';

export const DEEPGRAM_API_URL = 'https://api.deepgram.com';
export const DEEPGRAM_MODEL = { provider: 'deepgram', id: 'nova-3' } as const;

/** `POST /v1/listen`'s address for a recording: Nova-3, punctuated and formatted, in the language picked or one it detects. */
export function deepgramUrl(baseUrl: string, language: string | null): string {
  const query = new URLSearchParams({ model: DEEPGRAM_MODEL.id, smart_format: 'true', punctuate: 'true' });
  if (language) query.set('language', language);
  else query.set('detect_language', 'true');
  return `${baseUrl.replace(/\/+$/, '')}/v1/listen?${query.toString()}`;
}

/** A `200` answer: the first channel's first alternative, and the audio's length (`metadata.duration`). */
export function readDeepgram(body: unknown): { text: string; seconds: number | null } {
  const answer = isObject(body) ? body : {};
  const results = isObject(answer.results) ? answer.results : {};
  const channel = Array.isArray(results.channels) && isObject(results.channels[0]) ? results.channels[0] : {};
  const alternative = Array.isArray(channel.alternatives) && isObject(channel.alternatives[0]) ? channel.alternatives[0] : {};
  const metadata = isObject(answer.metadata) ? answer.metadata : {};
  return { text: typeof alternative.transcript === 'string' ? alternative.transcript.trim() : '', seconds: secondsOf(metadata.duration) };
}

/** Deepgram's error words (`err_msg`), if any. */
function saidOf(text: string, keys: ReadonlyArray<string | null>): string | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    const said = isObject(parsed) ? (parsed.err_msg ?? parsed.message) : null;
    return typeof said === 'string' && said.trim() ? redactProviderText(firstLine(said), keys) : null;
  } catch {
    return null;
  }
}

export function deepgramEngine(options: { apiKey: string; baseUrl?: string | null; label?: string }): TranscriptionEngine {
  const label = options.label ?? 'Deepgram';
  const baseUrl = options.baseUrl ?? DEEPGRAM_API_URL;
  const rate = transcriptionRate(DEEPGRAM_MODEL);
  return {
    provider: 'deepgram',
    label,
    model: { ...DEEPGRAM_MODEL },
    rate,
    rateOf: () => rate,
    async transcribe(input: TranscribeInput, http: EngineHttp): Promise<TranscribeResult> {
      const answer = await sendOrFail(
        http,
        {
          method: 'POST',
          url: deepgramUrl(baseUrl, input.language),
          headers: { authorization: `Token ${options.apiKey}`, 'content-type': AUDIO_FILES[input.kind].mediaType, accept: 'application/json' },
          body: Buffer.from(input.audio),
        },
        label,
      );
      if (answer.status < 200 || answer.status >= 300) throw refusalByStatus(label, answer.status, saidOf(await answer.read(64 * 1024).catch(() => ''), [options.apiKey]));
      const read = readDeepgram(await readJson(answer, label));
      return { ...read, model: { ...DEEPGRAM_MODEL }, charged: null };
    },
  };
}

