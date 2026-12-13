import { describe, expect, it } from 'vitest';
import { elevenLabsEngine, elevenLabsForm, readElevenLabs } from '../elevenlabs.js';
import { bodyText, fakeHttp, WEBM } from './fake-http.js';

describe('ElevenLabs', () => {
  it('sends Scribe v3, the file, no timestamps or events, and the language only when one was picked', () => {
    const auto = elevenLabsForm({ audio: WEBM, kind: 'webm', language: null }, 'b').body.toString('latin1');
    expect(auto).toContain('name="model_id"\r\n\r\nscribe_v3\r\n');
    expect(auto).toContain('name="file"; filename="dictation.webm"\r\ncontent-type: audio/webm');
    expect(auto).toContain('name="tag_audio_events"\r\n\r\nfalse\r\n');
    expect(auto).toContain('name="timestamps_granularity"\r\n\r\nnone\r\n');
    expect(auto).not.toContain('language_code');
    expect(elevenLabsForm({ audio: WEBM, kind: 'webm', language: 'de' }, 'b').body.toString('latin1')).toContain('name="language_code"\r\n\r\nde\r\n');
  });

  it('answers the text and the audio’s length, with the key in its own header', async () => {
    const fake = fakeHttp([{ status: 200, body: { language_code: 'eng', language_probability: 0.99, text: ' Draft the launch notes. ', audio_duration_secs: 3.4, words: [] } }]);
    const result = await elevenLabsEngine({ apiKey: 'el-test-key-000000000000' }).transcribe({ audio: WEBM, kind: 'webm', language: null }, fake.http);
    expect(result).toEqual({ text: 'Draft the launch notes.', seconds: 3.4, model: { provider: 'elevenlabs', id: 'scribe_v3' }, charged: null });
    expect(fake.requests[0]).toMatchObject({ method: 'POST', url: 'https://api.elevenlabs.io/v1/speech-to-text', headers: { 'xi-api-key': 'el-test-key-000000000000' } });
    expect(bodyText(fake.requests[0]!)).toContain('scribe_v3');
    expect(readElevenLabs({ text: 'x' })).toEqual({ text: 'x', seconds: null });
  });

  it('lets the next engine try on a refused key, and refuses audio it rejects with its words', async () => {
    const engine = elevenLabsEngine({ apiKey: 'el-test-key-000000000000', baseUrl: 'http://127.0.0.1:9100/' });
    const key = await engine.transcribe({ audio: WEBM, kind: 'webm', language: null }, fakeHttp([{ status: 401, body: { detail: { status: 'invalid_api_key', message: 'Invalid API key' } } }]).http).catch((e: unknown) => e);
    expect(key).toMatchObject({ failure: 'unavailable' });
    const fake = fakeHttp([{ status: 422, body: { detail: [{ loc: ['body', 'file'], msg: 'The audio is too short.', type: 'value_error' }] } }]);
    const short = await engine.transcribe({ audio: WEBM, kind: 'webm', language: null }, fake.http).catch((e: unknown) => e);
    expect(short).toMatchObject({ failure: 'refused', message: "ElevenLabs couldn't transcribe this recording: The audio is too short." });
    expect(fake.requests[0]!.url).toBe('http://127.0.0.1:9100/v1/speech-to-text');
  });
});
