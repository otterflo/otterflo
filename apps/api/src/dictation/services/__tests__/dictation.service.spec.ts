import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import type { ModelProvidersService } from '../../../model-providers/services/model-providers.service.js';
import { ModelHttpError, type postBody } from '../../../search-answers/lib/model-http.js';
import type { AnswerHold, AnswerOutcome, HeldCallTable, LedgerService } from '../../../spend/services/ledger.service.js';
import type { DictationEngine, DictationEnginesService } from '../dictation-engines.service.js';
import { DICTATIONS_PER_MINUTE, DictationService, limitDictationRate } from '../dictation.service.js';

const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64)]);
const OWN: DictationEngine = { kind: 'own', label: 'OpenAI', model: { provider: 'openai', id: 'gpt-transcribe' }, baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-own-secret-0000', rate: 0.0045 };
const CLOUD: DictationEngine = { kind: 'cloud', label: 'Otterflo Cloud', model: { provider: 'openai', id: 'gpt-transcribe' }, rate: 0.0045 };

type Answer = { status: number; body: unknown; headers?: Record<string, string> } | Error;

/** The service on stand-ins, with a fake provider that answers what it is given and keeps what it was sent. No provider is ever called. */
function setup(engine: DictationEngine | null, answers: Answer[]) {
  const seen = {
    holds: [] as AnswerHold[],
    settled: [] as Array<{ id: string; outcome: AnswerOutcome; table: HeldCallTable | undefined }>,
    calls: [] as Array<{ url: string; headers: Record<string, string>; body: Buffer }>,
    minted: [] as Array<{ model: string; maxCostCents: number }>,
    revoked: [] as string[],
    cloudOff: 0,
  };
  const engines = {
    allowPrivate: true,
    engineFor: async () => engine,
    markCloudUnavailable: () => void seen.cloudOff++,
  } as unknown as DictationEnginesService;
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
    seen.calls.push({ url, headers, body: Buffer.from(body) });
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
  it("transcribes with the workspace's own key, holds ten minutes and charges the provider's count", async () => {
    const { service, seen } = setup(OWN, [{ status: 200, body: { text: ' Book the room for Dana Brooks. ', usage: { type: 'duration', seconds: 12 } } }]);
    const result = await service.transcribe(actor, 'w1', { audio: WEBM, language: 'en-US', seconds: 11.6 }, live());
    expect(result).toEqual({ text: 'Book the room for Dana Brooks.', seconds: 12 });
    expect(seen.calls[0]!.url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(seen.calls[0]!.headers.authorization).toBe('Bearer sk-own-secret-0000');
    expect(seen.calls[0]!.body.toString('latin1')).toContain('name="language"\r\n\r\nen\r\n');
    expect(seen.holds[0]).toMatchObject({ workspaceId: 'w1', userId: 'u1', model: OWN.model, included: false, worstCents: expect.closeTo(4.5, 10), priced: true, dictation: true });
    expect(seen.settled).toEqual([{ id: seen.holds[0]!.answerId, table: 'dictations', outcome: { status: 'finished', chargeCents: expect.closeTo(0.09, 10), costCents: expect.closeTo(0.09, 10), inputTokens: 0, outputTokens: 0, seconds: 12 } }]);
  });

  it('charges the recorder’s count when the provider gave no duration', async () => {
    const { service, seen } = setup(OWN, [{ status: 200, body: { text: 'Hello.' } }]);
    expect(await service.transcribe(actor, 'w1', { audio: WEBM, language: 'auto', seconds: 20 }, live())).toEqual({ text: 'Hello.', seconds: 20 });
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'finished', chargeCents: expect.closeTo(0.15, 10), costCents: null });
    expect(seen.calls[0]!.body.toString('latin1')).not.toContain('name="language"');
  });

  it('answers nothing_heard for an empty transcript, still charged', async () => {
    const { service, seen } = setup(OWN, [{ status: 200, body: { text: '   ', usage: { type: 'duration', seconds: 3 } } }]);
    expect(await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 3 }, live()))).toMatchObject({ status: 422, code: 'nothing_heard' });
    expect(seen.settled[0]!.outcome.chargeCents).toBeCloseTo(0.0225, 10);
  });

  it("never passes on a refused key's words, and charges nothing for a refusal", async () => {
    const { service, seen } = setup(OWN, [{ status: 401, body: { error: { message: 'Incorrect API key provided: sk-own-secret-0000.' } } }]);
    const refused = await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 3 }, live()));
    expect(refused).toEqual({ status: 502, code: 'transcription_failed', message: "OpenAI refused the workspace's key. An owner or admin can check it in Settings › Models." });
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'failed', chargeCents: 0 });
  });

  it('charges nothing for a call that never connected, and its estimate for one cut after it went out', async () => {
    const never = setup(OWN, [new ModelHttpError('unreachable', 'down', false)]);
    expect(await refusal(never.service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 30 }, live()))).toMatchObject({ status: 502, code: 'transcription_failed', message: "OpenAI can't be reached right now. Try again in a few minutes." });
    expect(never.seen.settled[0]!.outcome).toMatchObject({ status: 'failed', chargeCents: 0 });
    const cut = setup(OWN, [new ModelHttpError('timeout', 'slow', true)]);
    expect(await refusal(cut.service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 30 }, live()))).toMatchObject({ status: 502, message: 'OpenAI took too long to transcribe this recording. Try again.' });
    expect(cut.seen.settled[0]!.outcome).toMatchObject({ status: 'failed', chargeCents: expect.closeTo(0.225, 10) });
  });

  it('sends nothing for a person who already went away', async () => {
    const { service, seen } = setup(OWN, []);
    const gone = new AbortController();
    gone.abort();
    await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 3 }, gone.signal));
    expect(seen.calls).toEqual([]);
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'canceled', chargeCents: 0 });
  });

  it("through Otterflo Cloud: a token for the recording's worst case, what the gateway charged, the token revoked", async () => {
    const { service, seen } = setup(CLOUD, [{ status: 200, body: { text: 'Ship it.', usage: { type: 'duration', seconds: 4 } }, headers: { 'x-otterflo-charged': 'used', 'x-otterflo-charged-micros': '300' } }]);
    expect(await service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 4 }, live())).toEqual({ text: 'Ship it.', seconds: 4 });
    expect(seen.minted).toEqual([{ model: 'gpt-transcribe', maxCostCents: expect.closeTo(4.5, 10) }]);
    expect(seen.calls[0]!.url).toBe('https://cloud.acme.example/models/openai/v1/audio/transcriptions');
    expect(seen.calls[0]!.headers.authorization).toBe('Bearer ofcm_minted');
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'finished', chargeCents: 0.03, costCents: 0.03 });
    expect(seen.revoked).toEqual(['mtk_1']);
  });

  it("turns server dictation off when the gateway says it isn't set up", async () => {
    const { service, seen } = setup(CLOUD, [
      { status: 503, body: { error: { code: 'provider_unavailable', message: "Dictation isn't set up on Otterflo Cloud yet. Nothing was charged." } }, headers: { 'x-otterflo-charged': 'none', 'x-otterflo-charged-micros': '0' } },
    ]);
    expect(await refusal(service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 4 }, live()))).toEqual({ status: 503, code: 'dictation_unavailable', message: "Dictation isn't set up on Otterflo Cloud yet. Nothing was charged." });
    expect(seen.cloudOff).toBe(1);
    expect(seen.settled[0]!.outcome).toMatchObject({ status: 'failed', chargeCents: 0 });
    expect(seen.revoked).toEqual(['mtk_1']);
  });

  it('refuses before anything is held: no engine, no audio, other audio, a bad language, too long', async () => {
    const none = setup(null, []);
    expect(await refusal(none.service.transcribe(actor, 'w1', { audio: WEBM, language: null, seconds: 3 }, live()))).toMatchObject({ status: 503, code: 'dictation_unavailable' });
    const { service, seen } = setup(OWN, []);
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
