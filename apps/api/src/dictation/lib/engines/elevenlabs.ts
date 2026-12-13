// ElevenLabs (contracts/product-api.md, "Dictation"): Scribe v3 through `POST /v1/speech-to-text`,
// a multipart form, the language picked or, on Auto, the one it finds. No timestamps, no audio
// events: only the words. Framework-free.
import { firstLine, redactProviderText } from '../../../images/lib/interactions.js';
import { transcriptionRate } from '../transcription.js';
import { type EngineHttp, isObject, multipartForm, readJson, refusalByStatus, secondsOf, sendOrFail, type TranscribeInput, type TranscribeResult, type TranscriptionEngine } from './engine.js';

export const ELEVENLABS_API_URL = 'https://api.elevenlabs.io';
export const ELEVENLABS_MODEL = { provider: 'elevenlabs', id: 'scribe_v3' } as const;

/** The form for a recording: Scribe v3, the file, and the language when one was picked. */
export function elevenLabsForm(input: TranscribeInput, boundary?: string): { contentType: string; body: Buffer } {
  return multipartForm(
    [
      ['model_id', ELEVENLABS_MODEL.id],
      ['tag_audio_events', 'false'],
      ['timestamps_granularity', 'none'],
      ...(input.language ? ([['language_code', input.language]] as const) : []),
    ],
    { field: 'file', kind: input.kind, audio: input.audio },
    boundary,
  );
}

/** A `200` answer: its text, and the audio's length (`audio_duration_secs`). */
export function readElevenLabs(body: unknown): { text: string; seconds: number | null } {
  const answer = isObject(body) ? body : {};
  return { text: typeof answer.text === 'string' ? answer.text.trim() : '', seconds: secondsOf(answer.audio_duration_secs) };
}

/** ElevenLabs' error words: `detail.message`, or a validation error's `msg`. */
function saidOf(text: string, keys: ReadonlyArray<string | null>): string | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    const detail = isObject(parsed) ? parsed.detail : null;
    const said = isObject(detail) ? detail.message : Array.isArray(detail) && isObject(detail[0]) ? detail[0].msg : typeof detail === 'string' ? detail : null;
    return typeof said === 'string' && said.trim() ? redactProviderText(firstLine(said), keys) : null;
  } catch {
    return null;
  }
}

export function elevenLabsEngine(options: { apiKey: string; baseUrl?: string | null; label?: string }): TranscriptionEngine {
  const label = options.label ?? 'ElevenLabs';
  const baseUrl = (options.baseUrl ?? ELEVENLABS_API_URL).replace(/\/+$/, '');
  const rate = transcriptionRate(ELEVENLABS_MODEL);
  return {
    provider: 'elevenlabs',
    label,
    model: { ...ELEVENLABS_MODEL },
    rate,
    rateOf: () => rate,
    async transcribe(input: TranscribeInput, http: EngineHttp): Promise<TranscribeResult> {
      const form = elevenLabsForm(input);
      const answer = await sendOrFail(
        http,
        { method: 'POST', url: `${baseUrl}/v1/speech-to-text`, headers: { 'xi-api-key': options.apiKey, 'content-type': form.contentType, accept: 'application/json' }, body: form.body },
        label,
      );
      if (answer.status < 200 || answer.status >= 300) throw refusalByStatus(label, answer.status, saidOf(await answer.read(64 * 1024).catch(() => ''), [options.apiKey]));
      const read = readElevenLabs(await readJson(answer, label));
      return { ...read, model: { ...ELEVENLABS_MODEL }, charged: null };
    },
  };
}
