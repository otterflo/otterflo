import { describe, expect, it } from 'vitest';
import { deepgramEngine, deepgramUrl, readDeepgram } from '../deepgram.js';
import { fakeHttp, WEBM } from './fake-http.js';

describe('Deepgram', () => {
  it('asks Nova-3 for the language picked, or to detect it on Auto', () => {
    expect(deepgramUrl('https://api.deepgram.com/', 'pt')).toBe('https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&language=pt');
    expect(deepgramUrl('https://api.deepgram.com', null)).toBe('https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&detect_language=true');
  });

  it('sends the recording as it is, with its own type and the key as a token', async () => {
    const fake = fakeHttp([
      { status: 200, body: { metadata: { duration: 7.25 }, results: { channels: [{ detected_language: 'en', alternatives: [{ transcript: ' Ship it Friday. ', confidence: 0.98 }] }] } } },
    ]);
    const result = await deepgramEngine({ apiKey: 'dg-test-key-0000000000' }).transcribe({ audio: WEBM, kind: 'mp4', language: null }, fake.http);
    expect(result).toEqual({ text: 'Ship it Friday.', seconds: 7.25, model: { provider: 'deepgram', id: 'nova-3' }, charged: null });
    expect(fake.requests[0]).toMatchObject({ method: 'POST', headers: { authorization: 'Token dg-test-key-0000000000', 'content-type': 'audio/mp4' } });
    expect(Buffer.isBuffer(fake.requests[0]!.body) && fake.requests[0]!.body.equals(WEBM)).toBe(true);
  });

  it('reads an answer without words or a duration as empty', () => {
    expect(readDeepgram({ results: { channels: [] } })).toEqual({ text: '', seconds: null });
    expect(readDeepgram(null)).toEqual({ text: '', seconds: null });
  });

  it('lets the next engine try on a refused key or an outage, and refuses bad audio with its words, keys taken out', async () => {
    const engine = deepgramEngine({ apiKey: 'dg-test-key-0000000000' });
    const key = await engine.transcribe({ audio: WEBM, kind: 'webm', language: null }, fakeHttp([{ status: 401, body: { err_code: 'INVALID_AUTH', err_msg: 'Invalid credentials.' } }]).http).catch((e: unknown) => e);
    expect(key).toMatchObject({ failure: 'unavailable', message: "Deepgram refused the workspace's key. An owner or admin can check it in Settings › Models." });
    const down = await engine.transcribe({ audio: WEBM, kind: 'webm', language: null }, fakeHttp([{ status: 503, body: 'Service Unavailable' }]).http).catch((e: unknown) => e);
    expect(down).toMatchObject({ failure: 'unavailable' });
    const bad = await engine.transcribe({ audio: WEBM, kind: 'webm', language: null }, fakeHttp([{ status: 400, body: { err_code: 'Bad Request', err_msg: 'Bad Request: failed to process audio: corrupt or unsupported data. Key dg-test-key-0000000000' } }]).http).catch((e: unknown) => e);
    expect(bad).toMatchObject({ failure: 'refused', status: 502 });
    expect((bad as Error).message).toContain('failed to process audio');
    expect((bad as Error).message).not.toContain('dg-test-key');
  });
});
