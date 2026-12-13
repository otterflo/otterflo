// AssemblyAI (contracts/product-api.md, "Dictation"): the recording uploaded (`POST /v2/upload`), a
// transcript made from it with AssemblyAI-STT-3.7, Universal-2 for the languages STT-3.7 lacks
// (`POST /v2/transcript`), read when it's done (`GET /v2/transcript/:id`), then deleted, so
// AssemblyAI keeps neither the transcript nor the recording (`DELETE /v2/transcript/:id`).
// Framework-free.
import { firstLine, redactProviderText } from '../../../images/lib/interactions.js';
import type { RunModel } from '../../../runs/lib/run-types.js';
import { transcriptionRate } from '../transcription.js';
import { EngineError, type EngineAnswer, type EngineHttp, isObject, readJson, refusalByStatus, secondsOf, sendOrFail, type TranscribeInput, type TranscribeResult, type TranscriptionEngine } from './engine.js';

export const ASSEMBLYAI_API_URL = 'https://api.assemblyai.com';
export const ASSEMBLYAI_MODELS = [
  { provider: 'assemblyai', id: 'assemblyai-stt-3-7' },
  { provider: 'assemblyai', id: 'universal-2' },
] as const;

/** How long a transcript may take, and how often it is asked for: a short dictation is done in seconds. */
export const ASSEMBLYAI_POLL: { readonly firstMs: number; readonly maxMs: number; readonly giveUpMs: number } = { firstMs: 500, maxMs: 2_000, giveUpMs: 120_000 };

/** The transcript's request: the uploaded audio, STT-3.7 then Universal-2, and the language picked or detected. */
export function assemblyAiTranscript(audioUrl: string, language: string | null): Record<string, unknown> {
  return {
    audio_url: audioUrl,
    speech_models: ASSEMBLYAI_MODELS.map((model) => model.id),
    ...(language ? { language_code: language } : { language_detection: true }),
  };
}

/** A finished transcript: its text, the audio's length (`audio_duration`, seconds), and the model that made it. */
export function readAssemblyAi(body: unknown): { status: string; text: string; seconds: number | null; model: RunModel; error: string | null } {
  const answer = isObject(body) ? body : {};
  const used = [answer.speech_model_used, answer.speech_model].find((value) => typeof value === 'string');
  const model = ASSEMBLYAI_MODELS.find((one) => one.id === used) ?? ASSEMBLYAI_MODELS[0];
  return {
    status: typeof answer.status === 'string' ? answer.status : '',
    text: typeof answer.text === 'string' ? answer.text.trim() : '',
    seconds: secondsOf(answer.audio_duration),
    model: { provider: model.provider, id: model.id },
    error: typeof answer.error === 'string' && answer.error.trim() ? answer.error.trim() : null,
  };
}

/** AssemblyAI's error words (`error`), if any. */
function saidOf(text: string, keys: ReadonlyArray<string | null>): string | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    const said = isObject(parsed) ? parsed.error : null;
    return typeof said === 'string' && said.trim() ? redactProviderText(firstLine(said), keys) : null;
  } catch {
    return text.trim() ? redactProviderText(firstLine(text), keys) : null;
  }
}

export function assemblyAiEngine(options: { apiKey: string; baseUrl?: string | null; label?: string; poll?: typeof ASSEMBLYAI_POLL }): TranscriptionEngine {
  const label = options.label ?? 'AssemblyAI';
  const baseUrl = (options.baseUrl ?? ASSEMBLYAI_API_URL).replace(/\/+$/, '');
  const poll = options.poll ?? ASSEMBLYAI_POLL;
  const rates = new Map<string, number | null>(ASSEMBLYAI_MODELS.map((model) => [model.id, transcriptionRate(model)]));
  const dearest = Math.max(...[...rates.values()].map((rate) => rate ?? 0));
  const auth = { authorization: options.apiKey };
  const refused = async (answer: EngineAnswer) => refusalByStatus(label, answer.status, saidOf(await answer.read(64 * 1024).catch(() => ''), [options.apiKey]));
  return {
    provider: 'assemblyai',
    label,
    model: { ...ASSEMBLYAI_MODELS[0] },
    rate: dearest,
    rateOf: (model) => rates.get(model.id) ?? null,
    async transcribe(input: TranscribeInput, http: EngineHttp): Promise<TranscribeResult> {
      const uploaded = await sendOrFail(http, { method: 'POST', url: `${baseUrl}/v2/upload`, headers: { ...auth, 'content-type': 'application/octet-stream' }, body: Buffer.from(input.audio) }, label);
      if (uploaded.status < 200 || uploaded.status >= 300) throw await refused(uploaded);
      const upload = await readJson(uploaded, label);
      const audioUrl = isObject(upload) && typeof upload.upload_url === 'string' ? upload.upload_url : null;
      if (!audioUrl) throw new EngineError('unavailable', 502, 'transcription_failed', `${label}'s answer couldn't be read. Try again.`);

      // From here the provider may bill: a failure is a call cut short, not one to send elsewhere.
      const created = await sendOrFail(
        http,
        { method: 'POST', url: `${baseUrl}/v2/transcript`, headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(assemblyAiTranscript(audioUrl, input.language)) },
        label,
      );
      if (created.status < 200 || created.status >= 300) throw await refused(created);
      const transcript = await readJson(created, label);
      const id = isObject(transcript) && typeof transcript.id === 'string' ? transcript.id : null;
      if (!id) throw new EngineError('cut', 502, 'transcription_failed', `${label}'s answer couldn't be read. Try again.`);
      const forget = () => sendOrFail(http, { method: 'DELETE', url: `${baseUrl}/v2/transcript/${encodeURIComponent(id)}`, headers: auth, body: null }, label).then(() => undefined, () => undefined);
      try {
        let waited = 0;
        let delay: number = poll.firstMs;
        for (;;) {
          await http.wait(delay);
          waited += delay;
          delay = Math.min(poll.maxMs, delay * 2);
          const polled = await sendOrFail(http, { method: 'GET', url: `${baseUrl}/v2/transcript/${encodeURIComponent(id)}`, headers: auth, body: null }, label);
          if (polled.status >= 500 || polled.status === 429) {
            if (waited >= poll.giveUpMs) throw new EngineError('cut', 502, 'transcription_failed', `${label} took too long to transcribe this recording. Try again.`);
            continue;
          }
          if (polled.status < 200 || polled.status >= 300) {
            const refusal = await refused(polled);
            throw new EngineError('cut', refusal.status, refusal.code, refusal.message);
          }
          const read = readAssemblyAi(await readJson(polled, label));
          if (read.status === 'completed') return { text: read.text, seconds: read.seconds, model: read.model, charged: null };
          if (read.status === 'error') {
            throw new EngineError('refused', 502, 'transcription_failed', `${label} couldn't transcribe this recording${read.error ? `: ${redactProviderText(firstLine(read.error), [options.apiKey])}` : '.'}`);
          }
          if (waited >= poll.giveUpMs) throw new EngineError('cut', 502, 'transcription_failed', `${label} took too long to transcribe this recording. Try again.`);
        }
      } finally {
        await forget();
      }
    },
  };
}
