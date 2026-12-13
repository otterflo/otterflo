import { describe, expect, it } from 'vitest';
import { ModelHttpError } from '../../../../search-answers/lib/model-http.js';
import { EngineError } from '../engine.js';
import { describeTranscriptionRefusal, openAiCompatibleEngine, readTranscription, transcriptionRequest } from '../openai-compatible.js';
import { bodyText, fakeHttp, WEBM } from './fake-http.js';

describe('transcriptionRequest', () => {
  const audio = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]);

  it('sends the audio under its own name, the model, json and the language, with the key as a bearer', () => {
    const request = transcriptionRequest({ baseUrl: 'https://api.openai.com/v1/', apiKey: 'sk-test-0000', model: 'gpt-transcribe' }, { audio, kind: 'webm', language: 'pt' }, 'b0undary');
    expect(request.url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(request.headers).toEqual({ 'content-type': 'multipart/form-data; boundary=b0undary', accept: 'application/json', authorization: 'Bearer sk-test-0000' });
    const text = request.body.toString('latin1');
    expect(text).toContain('content-disposition: form-data; name="file"; filename="dictation.webm"\r\ncontent-type: audio/webm\r\n\r\n');
    expect(request.body.includes(audio)).toBe(true);
    expect(text).toContain('name="model"\r\n\r\ngpt-transcribe\r\n');
    expect(text).toContain('name="response_format"\r\n\r\njson\r\n');
    expect(text).toContain('name="language"\r\n\r\npt\r\n');
    expect(text.endsWith('--b0undary--\r\n')).toBe(true);
  });

  it('sends no language for auto, and no authorization without a key', () => {
    const request = transcriptionRequest({ baseUrl: 'http://127.0.0.1:9000/v1', apiKey: null, model: 'whisper-large-v3' }, { audio, kind: 'mp4', language: null }, 'b');
    expect(request.headers.authorization).toBeUndefined();
    expect(request.body.toString('latin1')).not.toContain('name="language"');
    expect(request.body.toString('latin1')).toContain('filename="dictation.mp4"\r\ncontent-type: audio/mp4');
  });
});

describe('readTranscription', () => {
  it('reads the text and the duration OpenAI counted', () => {
    expect(readTranscription({ text: '  Hello there.  ', usage: { type: 'duration', seconds: 3.2 } })).toEqual({ text: 'Hello there.', seconds: 3.2 });
  });

  it('has no duration from token usage or none, and no text from a strange answer', () => {
    expect(readTranscription({ text: 'Hi', usage: { type: 'tokens', input_tokens: 10, output_tokens: 2 } })).toEqual({ text: 'Hi', seconds: null });
    expect(readTranscription({ text: 'Hi' })).toEqual({ text: 'Hi', seconds: null });
    expect(readTranscription(['nope'])).toEqual({ text: '', seconds: null });
    expect(readTranscription({ text: 'x', usage: { type: 'duration', seconds: -1 } }).seconds).toBeNull();
  });
});

describe('describeTranscriptionRefusal', () => {
  const body = (message: string, code?: string) => JSON.stringify({ error: { message, ...(code ? { code } : {}) } });

  it("never passes on the words of a refused key of the workspace's own, and lets the next engine try", () => {
    const refusal = describeTranscriptionRefusal('OpenAI', 401, body('Incorrect API key provided: sk-test-****1234.'), { throughCloud: false, keys: ['sk-test-secret-1234'] });
    expect(refusal).toMatchObject({ failure: 'unavailable', status: 502, code: 'transcription_failed', message: "OpenAI refused the workspace's key. An owner or admin can check it in Settings › Models." });
  });

  it('says a too-large recording and a busy provider plainly', () => {
    expect(describeTranscriptionRefusal('OpenAI', 413, '', { throughCloud: false })).toMatchObject({ failure: 'refused', status: 413, code: 'too_large' });
    expect(describeTranscriptionRefusal('OpenAI', 429, body('Rate limit reached for org-abc123 on requests.'), { throughCloud: false })).toMatchObject({ failure: 'unavailable', status: 429, code: 'rate_limited' });
  });

  it("takes keys out of a provider's other errors, and sends a refused recording nowhere else", () => {
    const refusal = describeTranscriptionRefusal('Acme speech', 400, body('Audio file is invalid for key sk-proj-AAAAAAAAAAAAAAAAAAAAAAAAAAAA.'), { throughCloud: false });
    expect(refusal).toMatchObject({ failure: 'refused', status: 502 });
    expect(refusal.message).toContain("Acme speech couldn't transcribe this recording: Audio file is invalid");
    expect(refusal.message).not.toContain('sk-proj-AAAA');
  });

  it("turns the gateway's provider_unavailable into dictation_unavailable, and server dictation off", () => {
    const refusal = describeTranscriptionRefusal('Otterflo Cloud', 503, body("Dictation isn't set up on Otterflo Cloud yet. Nothing was charged.", 'provider_unavailable'), { throughCloud: true });
    expect(refusal).toMatchObject({ status: 503, code: 'dictation_unavailable', message: "Dictation isn't set up on Otterflo Cloud yet. Nothing was charged.", cloudOff: true });
  });

  it("passes on the gateway's plan refusals and its refusal of the recording in its words", () => {
    const plan = describeTranscriptionRefusal('Otterflo Cloud', 403, body('There isn’t enough left in this plan to transcribe this recording right now. Nothing was charged.', 'run_budget'), { throughCloud: true });
    expect(plan).toMatchObject({ failure: 'refused', status: 403, code: 'plan_limit' });
    expect(describeTranscriptionRefusal('Otterflo Cloud', 401, body('Unknown token.', 'token_unknown'), { throughCloud: true })).toMatchObject({ status: 503, code: 'dictation_unavailable' });
    const refused = describeTranscriptionRefusal('Otterflo Cloud', 422, body("The recording couldn't be transcribed: no audio.", 'transcription_refused'), { throughCloud: true });
    expect(refused).toMatchObject({ failure: 'refused', status: 502, code: 'transcription_failed' });
    expect(refused.message).toContain("The recording couldn't be transcribed: no audio.");
  });
});

describe('openAiCompatibleEngine', () => {
  const engine = (throughCloud = false) =>
    openAiCompatibleEngine({ provider: throughCloud ? 'cloud' : 'openai', label: throughCloud ? 'Otterflo Cloud' : 'OpenAI', model: { provider: 'openai', id: 'gpt-transcribe' }, baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-own-0000000000', rate: 0.0045, throughCloud });

  it('answers the text and the duration, and no charge from a provider', async () => {
    const fake = fakeHttp([{ status: 200, body: { text: ' Hi Sam. ', usage: { type: 'duration', seconds: 2.5 } } }]);
    expect(await engine().transcribe({ audio: WEBM, kind: 'webm', language: null }, fake.http)).toEqual({ text: 'Hi Sam.', seconds: 2.5, model: { provider: 'openai', id: 'gpt-transcribe' }, charged: null });
    expect(fake.requests[0]).toMatchObject({ method: 'POST', url: 'https://api.openai.com/v1/audio/transcriptions' });
    expect(bodyText(fake.requests[0]!)).toContain('gpt-transcribe');
  });

  it("reads what Otterflo Cloud's gateway charged, on an answer and on a refusal", async () => {
    const ok = fakeHttp([{ status: 200, body: { text: 'Hi.' }, headers: { 'x-otterflo-charged': 'used', 'x-otterflo-charged-micros': '450' } }]);
    expect((await engine(true).transcribe({ audio: WEBM, kind: 'webm', language: null }, ok.http)).charged).toEqual({ kind: 'used', cents: 0.045 });
    const refused = fakeHttp([{ status: 503, body: { error: { code: 'provider_unavailable', message: 'Off.' } }, headers: { 'x-otterflo-charged': 'none', 'x-otterflo-charged-micros': '0' } }]);
    const error = await engine(true).transcribe({ audio: WEBM, kind: 'webm', language: null }, refused.http).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EngineError);
    expect(error).toMatchObject({ cloudOff: true, charged: { kind: 'none', cents: 0 } });
  });

  it('tells a call that never connected from one cut after it went out', async () => {
    const unreached = await engine().transcribe({ audio: WEBM, kind: 'webm', language: null }, fakeHttp([new ModelHttpError('unreachable', 'down', false)]).http).catch((caught: unknown) => caught);
    expect(unreached).toMatchObject({ failure: 'unreached', message: "OpenAI can't be reached right now. Try again in a few minutes." });
    const cut = await engine().transcribe({ audio: WEBM, kind: 'webm', language: null }, fakeHttp([new ModelHttpError('timeout', 'slow', true)]).http).catch((caught: unknown) => caught);
    expect(cut).toMatchObject({ failure: 'cut', message: 'OpenAI took too long to transcribe this recording. Try again.' });
    const unreadable = await engine().transcribe({ audio: WEBM, kind: 'webm', language: null }, fakeHttp([{ status: 200, body: 'not json' }]).http).catch((caught: unknown) => caught);
    expect(unreadable).toMatchObject({ failure: 'cut' });
  });
});
