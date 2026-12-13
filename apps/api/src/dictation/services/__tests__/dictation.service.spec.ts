import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import type { ModelProvidersService } from '../../../model-providers/services/model-providers.service.js';
import { ModelHttpError, type postBody } from '../../../search-answers/lib/model-http.js';
import type { AnswerHold, AnswerOutcome, HeldCallTable, LedgerService } from '../../../spend/services/ledger.service.js';
import { deepgramEngine } from '../../lib/engines/deepgram.js';
import { elevenLabsEngine } from '../../lib/engines/elevenlabs.js';
import type { TranscriptionEngine } from '../../lib/engines/engine.js';
import { openAiCompatibleEngine } from '../../lib/engines/openai-compatible.js';
import type { DictationEnginesService, EngineChoice } from '../dictation-engines.service.js';
import { DICTATIONS_PER_MINUTE, DictationService, limitDictationRate } from '../dictation.service.js';

const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64)]);
const OPENAI = openAiCompatibleEngine({ provider: 'openai', label: 'OpenAI', model: { provider: 'openai', id: 'gpt-transcribe' }, baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-own-secret-0000', rate: 0.0045 });
const ELEVENLABS = elevenLabsEngine({ apiKey: 'el-own-secret-0000' });
const DEEPGRAM = deepgramEngine({ apiKey: 'dg-own-secret-0000' });

const own = (id: string, engine: TranscriptionEngine): EngineChoice => ({
  id,
  provider: engine.provider as EngineChoice['provider'],
  label: engine.label,
  model: engine.model,
  dollarsPerMinute: engine.rate,
  cloud: false,
  open: async () => ({ engine, release: async () => undefined }),
});

type Answer = { status: number; body: unknown; headers?: Record<string, string> } | Error;

/** The service on stand-ins, with a fake provider that answers what it is given and keeps what it was sent. No provider is ever called. */
function setup(choices: EngineChoice[] | 'cloud', answers: Answer[]) {
  const seen = {
    holds: [] as AnswerHold[],
    settled: [] as Array<{ id: string; outcome: AnswerOutcome; table: HeldCallTable | undefined }>,
    calls: [] as Array<{ url: string; headers: Record<string, string>; body: Buffer }>,
    minted: [] as Array<{ model: string; maxCostCents: number }>,
    revoked: [] as string[],
    cloudOff: 0,
  };
  const providers = {
    cloud: {
      checkStart: async () => undefined,
      forTranscription: async (_call: unknown, model: string, maxCostCents: number) => {
        seen.minted.push({ model, maxCostCents });
        return { apiKey: 'ofcm_minted', baseUrl: 'https://cloud.acme.example/models/openai/v1', tokenId: 'mtk_1' };
      },
      revokeToken: async (tokenId: string) => void seen.revoked.push(tokenId),
    },
  } as unknown as ModelProvidersService;
  const cloudChoice: EngineChoice = {
    id: 'cloud',
    provider: 'cloud',
    label: 'Otterflo Cloud',
    model: { provider: 'otterflo', id: 'otterflo-dictation' },
    dollarsPerMinute: 0.0045,
    cloud: true,
    open: async (call) => {
      const token = await providers.cloud.forTranscription({ id: call.id, workspaceId: call.workspaceId, userId: call.userId }, 'otterflo-dictation', call.worstCents);
      const engine = openAiCompatibleEngine({ provider: 'cloud', label: 'Otterflo Cloud', model: { provider: 'otterflo', id: 'otterflo-dictation' }, baseUrl: token.baseUrl, apiKey: token.apiKey, rate: 0.0045, throughCloud: true });
      return { engine, release: () => providers.cloud.revokeToken(token.tokenId) };
    },
  };
  const engines = {
    allowPrivate: true,
    candidates: async () => (choices === 'cloud' ? [cloudChoice] : choices),
    markCloudUnavailable: () => void seen.cloudOff++,
  } as unknown as DictationEnginesService;
  const ledger = {
    settleStaleAnswers: async () => 0,
    holdAnswer: async (hold: AnswerHold) => void seen.holds.push(hold),
    settleAnswer: async (id: string, outcome: AnswerOutcome, table?: HeldCallTable) => {
      seen.settled.push({ id, outcome, table });
      return true;
    },
  } as unknown as LedgerService;
  const access = { membership: async () => ({ role: 'member' }) } as never;
  const redis = { client: { incr: async () => 1, expire: async () => 1 } } as never;
  const service = new DictationService(engines, providers, ledger, access, redis);
  service.post = (async (url, headers, body) => {
    seen.calls.push({ url, headers, body: Buffer.from(body ?? '') });
    const next = answers.shift();
    if (!next) throw new Error('The fake provider has no more answers.');
    if (next instanceof Error) throw next;
    const text = typeof next.body === 'string' ? next.body : JSON.stringify(next.body);
    return {
      status: next.status,
      ...(next.headers ? { headers: next.headers } : {}),
      chunks: (async function* () {
        yield text;
      })(),
      text: async () => text,
    };
  }) as typeof postBody;
  service.sleep = async () => undefined;
  return { service, seen };
}

const actor = { userId: 'u1' } as never;
const live = () => new AbortController().signal;
const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(AppError);
  return { status: (error as AppError).getStatus(), code: (error as AppError).code, message: (error as AppError).message };
};

describe('transcribing a recording (contracts/product-api.md, "Dictation")', () => {
  it("transcribes on the first engine, holds ten minutes at the dearest it may go to, and charges the provider's count", async () => {
    const { service, seen } = setup([own('p-el', ELEVENLABS), own('p-openai', OPENAI)], [{ status: 200, body: { text: ' Book the room for Dana Brooks. ', audio_duration_secs: 12 } }]);
    const result = await service.transcribe(actor, 'w1', { audio: WEBM, language: 'en-US', seconds: 11.6 }, live());
    expect(result).toEqual({ text: 'Book the room for Dana Brooks.', seconds: 12 });
    expect(seen.calls.map((call) => call.url)).toEqual(['https://api.elevenlabs.io/v1/speech-to-text']);
    expect(seen.calls[0]!.headers['xi-api-key']).toBe('el-own-secret-0000');
    expect(seen.calls[0]!.body.toString('latin1')).toContain('name="language_code"\r\n\r\nen\r\n');
    expect(seen.holds[0]).toMatchObject({ workspaceId: 'w1', userId: 'u1', model: { provider: 'elevenlabs', id: 'scribe_v3' }, worstCents: expect.closeTo(4.5, 10), priced: true, dictation: true });
    expect(seen.settled).toEqual([
      {
        id: seen.holds[0]!.answerId,
        table: 'dictations',
        outcome: { status: 'finished', chargeCents: expect.closeTo((12 / 60) * (0.2 / 60) * 100, 10), costCents: expect.closeTo((12 / 60) * (0.2 / 60) * 100, 10), inputTokens: 0, outputTokens: 0, seconds: 12, model: { provider: 'elevenlabs', id: 'scribe_v3' } },
      },
    ]);
  });

  it('falls back to the next engine when one is out or refuses its key, and charges the one that answered', async () => {
    const { service, seen } = setup(
      [own('p-el', ELEVENLABS), own('p-dg', DEEPGRAM), own('p-openai', OPENAI)],
      [new ModelHttpError('unreachable', 'down', false), { status: 401, body: { err_msg: 'Invalid credentials.' } }, { status: 200, body: { text: 'Ship it.', usage: { type: 'duration', seconds: 20 } } }],
    );
    expect(await service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 20 }, live())).toEqual({ text: 'Ship it.', seconds: 20 });
    expect(seen.calls.map((call) => new URL(call.url).host)).toEqual(['api.elevenlabs.io', 'api.deepgram.com', 'api.openai.com']);
    expect(seen.settled).toHaveLength(1);
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'finished', chargeCents: expect.closeTo(0.15, 10), costCents: expect.closeTo(0.15, 10), model: { provider: 'openai', id: 'gpt-transcribe' } });
  });

  it('sends a recording the provider refused nowhere else, and charges nothing', async () => {
    const { service, seen } = setup([own('p-el', ELEVENLABS), own('p-openai', OPENAI)], [{ status: 422, body: { detail: [{ msg: 'The audio is too short.' }] } }]);
    expect(await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 0.1 }, live()))).toEqual({ status: 502, code: 'transcription_failed', message: "ElevenLabs couldn't transcribe this recording: The audio is too short." });
    expect(seen.calls).toHaveLength(1);
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'failed', chargeCents: 0 });
  });

  it('answers the last engine’s refusal when every one is out', async () => {
    const { service, seen } = setup([own('p-el', ELEVENLABS), own('p-openai', OPENAI)], [{ status: 503, body: 'down' }, { status: 401, body: { error: { message: 'Incorrect API key provided: sk-own-secret-0000.' } } }]);
    expect(await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 3 }, live()))).toEqual({ status: 502, code: 'transcription_failed', message: "OpenAI refused the workspace's key. An owner or admin can check it in Settings › Models." });
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'failed', chargeCents: 0 });
  });

  it("charges Otterflo's count when the provider gave none, and the recording's estimate for a call cut after it went out", async () => {
    const counted = setup([own('p-openai', OPENAI)], [{ status: 200, body: { text: 'Hello.' } }]);
    expect(await counted.service.transcribe(actor, 'w1', { audio: WEBM, language: 'auto', seconds: 20 }, live())).toEqual({ text: 'Hello.', seconds: 20 });
    expect(counted.seen.settled[0]!.outcome).toMatchObject({ chargeCents: expect.closeTo(0.15, 10), costCents: null });
    const cut = setup([own('p-openai', OPENAI), own('p-el', ELEVENLABS)], [new ModelHttpError('timeout', 'slow', true)]);
    expect(await refusal(cut.service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 30 }, live()))).toMatchObject({ status: 502, message: 'OpenAI took too long to transcribe this recording. Try again.' });
    expect(cut.seen.calls).toHaveLength(1);
    expect(cut.seen.settled[0]!.outcome).toMatchObject({ status: 'failed', chargeCents: expect.closeTo(0.225, 10) });
  });

  it('answers nothing_heard for an empty transcript, still charged', async () => {
    const { service, seen } = setup([own('p-openai', OPENAI)], [{ status: 200, body: { text: '   ', usage: { type: 'duration', seconds: 3 } } }]);
    expect(await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 3 }, live()))).toMatchObject({ status: 422, code: 'nothing_heard' });
    expect(seen.settled[0]!.outcome.chargeCents).toBeCloseTo(0.0225, 10);
  });

  it('sends nothing for a person who already went away', async () => {
    const { service, seen } = setup([own('p-openai', OPENAI)], []);
    const gone = new AbortController();
    gone.abort();
    await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 3 }, gone.signal));
    expect(seen.calls).toEqual([]);
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'canceled', chargeCents: 0 });
  });

  it("through Otterflo Cloud: a token for the recording's worst case, what the gateway charged, the token revoked", async () => {
    const { service, seen } = setup('cloud', [{ status: 200, body: { text: 'Ship it.', usage: { type: 'duration', seconds: 4 } }, headers: { 'x-otterflo-charged': 'used', 'x-otterflo-charged-micros': '300' } }]);
    expect(await service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 4 }, live())).toEqual({ text: 'Ship it.', seconds: 4 });
    expect(seen.minted).toEqual([{ model: 'otterflo-dictation', maxCostCents: expect.closeTo(4.5, 10) }]);
    expect(seen.calls[0]!.url).toBe('https://cloud.acme.example/models/openai/v1/audio/transcriptions');
    expect(seen.calls[0]!.headers.authorization).toBe('Bearer ofcm_minted');
    expect(seen.calls[0]!.body.toString('latin1')).toContain('name="model"\r\n\r\notterflo-dictation\r\n');
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'finished', chargeCents: 0.03, costCents: 0.03 });
    expect(seen.revoked).toEqual(['mtk_1']);
  });

  it("turns server dictation off when the gateway says it can't serve", async () => {
    const { service, seen } = setup('cloud', [
      { status: 503, body: { error: { code: 'provider_unavailable', message: "Dictation isn't set up on Otterflo Cloud yet. Nothing was charged." } }, headers: { 'x-otterflo-charged': 'none', 'x-otterflo-charged-micros': '0' } },
    ]);
    expect(await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 4 }, live()))).toEqual({ status: 503, code: 'dictation_unavailable', message: "Dictation isn't set up on Otterflo Cloud yet. Nothing was charged." });
    expect(seen.cloudOff).toBe(1);
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'failed', chargeCents: 0 });
    expect(seen.revoked).toEqual(['mtk_1']);
  });

  it('refuses before anything is held: no engine, no audio, other audio, a bad language, too long', async () => {
    const none = setup([], []);
    expect(await refusal(none.service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 3 }, live()))).toMatchObject({ status: 503, code: 'dictation_unavailable' });
    const { service, seen } = setup([own('p-openai', OPENAI)], []);
    expect(await refusal(service.transcribe(actor, 'w1', { audio: null, language: null, seconds: null }, live()))).toMatchObject({ status: 400, code: 'invalid' });
    expect(await refusal(service.transcribe(actor, 'w1', { audio: Buffer.from('%PDF-1.7 not audio at all'), language: null, seconds: 3 }, live()))).toMatchObject({ status: 400, message: 'Send the recording as WebM, Ogg, MP4 or WAV audio.' });
    expect(await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: 'english', seconds: 3 }, live()))).toMatchObject({ status: 400 });
    expect(await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 700 }, live()))).toMatchObject({ status: 413, code: 'too_large' });
    expect(seen.holds).toEqual([]);
  });
});

describe('limitDictationRate', () => {
  it(`allows ${DICTATIONS_PER_MINUTE} recordings a minute, and fails closed without Redis`, async () => {
    let count = 0;
    const redis = { incr: async () => ++count, expire: async () => 1 };
    for (let i = 0; i < DICTATIONS_PER_MINUTE; i++) await limitDictationRate(redis, 'u1');
    expect(await refusal(limitDictationRate(redis, 'u1'))).toMatchObject({ status: 429, code: 'rate_limited' });
    expect(await refusal(limitDictationRate({ incr: async () => Promise.reject(new Error('down')), expire: async () => 1 }, 'u1'))).toMatchObject({ status: 503, code: 'unavailable' });
  });
});
