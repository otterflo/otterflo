import { describe, expect, it } from 'vitest';
import { assemblyAiEngine, assemblyAiTranscript, readAssemblyAi } from '../assemblyai.js';
import { fakeHttp, WEBM } from './fake-http.js';

const poll = { firstMs: 500, maxMs: 2_000, giveUpMs: 6_000 };

describe('AssemblyAI', () => {
  it('asks for STT-3.7, then Universal-2, in the language picked or one it detects', () => {
    expect(assemblyAiTranscript('https://cdn.assemblyai.example/upload/1', 'fr')).toEqual({ audio_url: 'https://cdn.assemblyai.example/upload/1', speech_models: ['assemblyai-stt-3-7', 'universal-2'], language_code: 'fr' });
    expect(assemblyAiTranscript('u', null)).toEqual({ audio_url: 'u', speech_models: ['assemblyai-stt-3-7', 'universal-2'], language_detection: true });
  });

  it('uploads, makes the transcript, waits for it, reads it and deletes it', async () => {
    const fake = fakeHttp([
      { status: 200, body: { upload_url: 'https://cdn.assemblyai.example/upload/1' } },
      { status: 200, body: { id: 'tr_1', status: 'queued' } },
      { status: 200, body: { id: 'tr_1', status: 'processing' } },
      { status: 200, body: { id: 'tr_1', status: 'completed', text: ' Book the room for Dana Brooks. ', audio_duration: 4, speech_model_used: 'universal-2' } },
      { status: 200, body: { id: 'tr_1', status: 'completed', text: '' } },
    ]);
    const engine = assemblyAiEngine({ apiKey: 'aai-test-key-0000000000', poll });
    const result = await engine.transcribe({ audio: WEBM, kind: 'webm', language: null }, fake.http);
    expect(result).toEqual({ text: 'Book the room for Dana Brooks.', seconds: 4, model: { provider: 'assemblyai', id: 'universal-2' }, charged: null });
    expect(fake.requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      'POST https://api.assemblyai.com/v2/upload',
      'POST https://api.assemblyai.com/v2/transcript',
      'GET https://api.assemblyai.com/v2/transcript/tr_1',
      'GET https://api.assemblyai.com/v2/transcript/tr_1',
      'DELETE https://api.assemblyai.com/v2/transcript/tr_1',
    ]);
    expect(fake.requests[0]!.headers).toEqual({ authorization: 'aai-test-key-0000000000', 'content-type': 'application/octet-stream' });
    expect(fake.waits).toEqual([500, 1000]);
    // The dearest of its models for the worst case; the one that answered for the charge.
    expect(engine.rate).toBe(0.0035);
    expect(engine.rateOf(result.model)).toBe(0.0025);
  });

  it('prices at STT-3.7 when the answer doesn’t say which model made it', () => {
    expect(readAssemblyAi({ status: 'completed', text: 'x', audio_duration: 2 }).model).toEqual({ provider: 'assemblyai', id: 'assemblyai-stt-3-7' });
  });

  it('refuses a transcript AssemblyAI couldn’t make, and still deletes it', async () => {
    const fake = fakeHttp([
      { status: 200, body: { upload_url: 'u' } },
      { status: 200, body: { id: 'tr_2', status: 'queued' } },
      { status: 200, body: { id: 'tr_2', status: 'error', error: 'Audio duration is too short.' } },
      { status: 200, body: {} },
    ]);
    const error = await assemblyAiEngine({ apiKey: 'aai-test-key-0000000000', poll }).transcribe({ audio: WEBM, kind: 'webm', language: 'en' }, fake.http).catch((e: unknown) => e);
    expect(error).toMatchObject({ failure: 'refused', message: "AssemblyAI couldn't transcribe this recording: Audio duration is too short." });
    expect(fake.requests.at(-1)).toMatchObject({ method: 'DELETE' });
  });

  it('gives up on a transcript that takes too long, as a call cut short', async () => {
    const answers = [{ status: 200, body: { upload_url: 'u' } }, { status: 200, body: { id: 'tr_3', status: 'queued' } }, ...Array.from({ length: 10 }, () => ({ status: 200, body: { id: 'tr_3', status: 'processing' } }))];
    const error = await assemblyAiEngine({ apiKey: 'aai-test-key-0000000000', poll }).transcribe({ audio: WEBM, kind: 'webm', language: null }, fakeHttp(answers).http).catch((e: unknown) => e);
    expect(error).toMatchObject({ failure: 'cut', message: 'AssemblyAI took too long to transcribe this recording. Try again.' });
  });

  it('lets the next engine try when the upload is refused for the key', async () => {
    const error = await assemblyAiEngine({ apiKey: 'aai-test-key-0000000000', poll }).transcribe({ audio: WEBM, kind: 'webm', language: null }, fakeHttp([{ status: 401, body: { error: 'Authentication error, API token missing/invalid' } }]).http).catch((e: unknown) => e);
    expect(error).toMatchObject({ failure: 'unavailable' });
  });
});
