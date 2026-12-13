// Dictation (contracts/product-api.md, "Dictation"; contracts/spend.md, "Dictation"): whether a
// workspace can transcribe on the server, and a recording transcribed on the workspace's own
// OpenAI key, an OpenAI-compatible provider or Otterflo Cloud's gateway, held and charged through
// the ledger, with nothing of the audio or the text kept. Every provider here is a fake server,
// and the cloud is the fake cloud with a fake gateway: no provider is ever called.
import { mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudOf, linkWithKey, resetCloud, serverAdminEmail, signUpWith, type Person } from './setup/cloud.js';
import { startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;

/** A WebM recording as far as the API looks: its EBML header, then bytes. */
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2048, 7)]);

/** A WAV of `seconds` of 16 kHz mono silence. */
function wav(seconds: number): Buffer {
  const data = Math.round(seconds * 16_000 * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data, 4);
  header.write('WAVEfmt ', 8, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16_000, 24);
  header.writeUInt32LE(32_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data, 40);
  return Buffer.concat([header, Buffer.alloc(data)]);
}

interface Call {
  path: string;
  authorization: string | null;
  /** The form's fields other than the file, and the file's name and type. */
  fields: Record<string, string>;
  file: { filename: string; type: string; bytes: number } | null;
}

/** The form a fake server was sent, read with the API's own reader's rules. */
function readForm(body: Buffer, contentType: string): Pick<Call, 'fields' | 'file'> {
  const boundary = /boundary=([^;]+)/.exec(contentType)?.[1] ?? '';
  const fields: Record<string, string> = {};
  let file: Call['file'] = null;
  for (const part of body.toString('latin1').split(`--${boundary}`).slice(1, -1)) {
    const [head, ...rest] = part.split('\r\n\r\n');
    const value = rest.join('\r\n\r\n').replace(/\r\n$/, '');
    const name = /name="([^"]+)"/.exec(head!)?.[1] ?? '';
    const filename = /filename="([^"]+)"/.exec(head!)?.[1];
    if (filename) file = { filename, type: /content-type: ([^\r\n]+)/i.exec(head!)?.[1] ?? '', bytes: Buffer.byteLength(value, 'latin1') };
    else fields[name] = value;
  }
  return { fields, file };
}

/** A fake transcription server: answers each call with the next answer (or the default), and keeps what it was sent. */
function fakeServer(answer: (call: Call) => { status: number; body: unknown; headers?: Record<string, string> }) {
  const calls: Call[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const call: Call = { path: req.url ?? '', authorization: req.headers.authorization ?? null, ...readForm(Buffer.concat(chunks), String(req.headers['content-type'] ?? '')) };
      calls.push(call);
      const reply = answer(call);
      res.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers }).end(JSON.stringify(reply.body));
    });
  });
  return { server, calls };
}

/** Speech providers' fake APIs, ElevenLabs', AssemblyAI's and Deepgram's paths on one server. Keeps what each was sent. */
function speechServer() {
  const calls: Array<{ method: string; path: string; auth: string | null; type: string | null; bytes: number; body: string }> = [];
  const state = { elevenLabsDown: false };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const auth = (req.headers['xi-api-key'] ?? req.headers.authorization ?? null) as string | null;
      calls.push({ method: req.method ?? '', path: req.url ?? '', auth, type: (req.headers['content-type'] as string | undefined) ?? null, bytes: body.length, body: body.toString('latin1') });
      const json = (status: number, value: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      const path = (req.url ?? '').split('?')[0];
      if (path === '/v1/speech-to-text') {
        if (state.elevenLabsDown) return json(503, { detail: { status: 'system_busy', message: 'Try again later.' } });
        return json(200, { language_code: 'eng', language_probability: 0.99, text: 'From ElevenLabs.', audio_duration_secs: 6, words: [] });
      }
      if (path === '/v1/listen') return json(200, { metadata: { duration: 9 }, results: { channels: [{ alternatives: [{ transcript: 'From Deepgram.' }] }] } });
      if (path === '/v2/upload') return json(200, { upload_url: 'https://cdn.assemblyai.example/upload/u1' });
      if (path === '/v2/transcript' && req.method === 'POST') return json(200, { id: 'tr_1', status: 'queued' });
      if (path === '/v2/transcript/tr_1' && req.method === 'GET') return json(200, { id: 'tr_1', status: 'completed', text: 'From AssemblyAI.', audio_duration: 5 });
      if (path === '/v2/transcript/tr_1' && req.method === 'DELETE') return json(200, { id: 'tr_1' });
      json(404, { error: 'Not found' });
    });
  });
  return { server, calls, state };
}

const listen = async (server: http.Server) => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

describe('dictation (e2e)', () => {
  let t: TestApp;
  let admin: Person;
  let alex: Person;
  let sam: Person;
  /** Alex's workspace, with model providers of its own; Sam is a member. */
  let ws: string;
  /** Alex's other workspace, with none: Otterflo Cloud's, once linked. */
  let bare: string;
  let provider: ReturnType<typeof fakeServer>;
  let providerUrl: string;
  let gateway: ReturnType<typeof fakeServer>;
  /** What the fake gateway answers next; `ok` by default. */
  let gatewayMode: 'ok' | 'off' = 'ok';
  let models: Json;
  let speech: ReturnType<typeof speechServer>;
  let speechUrl: string;
  /** Alex's third workspace, with speech providers only. */
  let studio: string;

  const info = async (person: Person, workspaceId: string) => (await person.agent.get(`/v1/workspaces/${workspaceId}/dictation`).expect(200)).body as Json;
  const dictate = (person: Person, workspaceId: string, audio: Buffer, fields: Record<string, string> = {}, filename = 'recording.webm') => {
    let request = person.agent.post(`/v1/workspaces/${workspaceId}/dictation`).attach('audio', audio, { filename, contentType: 'audio/webm' });
    for (const [name, value] of Object.entries(fields)) request = request.field(name, value);
    return request;
  };
  const rows = async (workspaceId: string) => (await t.db.query(`SELECT * FROM dictations WHERE workspace_id = $1 ORDER BY created_at`, [workspaceId])).rows as Json[];

  beforeAll(async () => {
    provider = fakeServer((call) => {
      if (call.authorization === 'Bearer sk-refused-0000000000') return { status: 401, body: { error: { message: 'Incorrect API key provided: sk-refused-0000000000.', code: 'invalid_api_key' } } };
      if (call.fields.language === 'xx') return { status: 200, body: { text: '  ', usage: { type: 'duration', seconds: 2 } } };
      return { status: 200, body: { text: ' Send the launch notes to Dana Brooks. ', usage: { type: 'duration', seconds: 40 } } };
    });
    providerUrl = await listen(provider.server);
    gateway = fakeServer((call) => {
      const token = call.authorization?.replace(/^Bearer /, '') ?? '';
      const minted = [...(models.fake.tokens as Map<string, Json>).values()].find((one) => one.token === token && !one.revoked);
      if (!minted || !minted.models.includes(call.fields.model)) return { status: 401, body: { error: { code: 'token_unknown', message: 'Unknown token.' } } };
      if (gatewayMode === 'off') return { status: 503, body: { error: { code: 'provider_unavailable', message: "Dictation isn't set up on Otterflo Cloud yet. Nothing was charged." } }, headers: { 'x-otterflo-charged': 'none', 'x-otterflo-charged-micros': '0' } };
      return { status: 200, body: { text: 'Ship the release on Friday.', usage: { type: 'duration', seconds: 8 } }, headers: { 'x-otterflo-charged': 'used', 'x-otterflo-charged-micros': '600' } };
    });
    const gatewayUrl = await listen(gateway.server);
    speech = speechServer();
    speechUrl = await listen(speech.server);
    const seed = join(mkdtempSync(join(tmpdir(), 'otterflo-dictation-')), 'seed.json');
    writeFileSync(seed, JSON.stringify({ cloud: { models: { gatewayUrl } } }));

    const adminEmail = serverAdminEmail();
    t = await startTestApp({ env: { OTTERFLO_CLOUD: 'fake', OTTERFLO_CLOUD_FAKE_SEED: seed, SERVER_ADMIN_EMAILS: adminEmail } });
    await resetCloud(t);
    const { CloudModelsService } = await import('../src/model-providers/services/cloud-models.service.js');
    models = t.app.get(CloudModelsService) as unknown as Json;
    models.fake.reset();
    models.forget();
    admin = await signUpWith(t, 'Jordan Bailey', adminEmail);
    alex = await signUpWith(t, 'Alex Morgan', `alex.${Date.now()}@acme.example`);
    sam = await signUpWith(t, 'Sam Taylor', `sam.${Date.now()}@acme.example`);
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    bare = (await t.createWorkspace(alex.agent, 'Acme Labs')).id;
    studio = (await t.createWorkspace(alex.agent, 'Acme Studio')).id;
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [studio, sam.userId]);
    await t.db.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`, [ws, sam.userId]);
  });
  afterAll(async () => {
    await (await cloudOf(t)).events.stop();
    await t?.close();
    provider?.server.close();
    gateway?.server.close();
    speech?.server.close();
  });

  it('says no server engine while nothing can transcribe, and refuses a recording with dictation_unavailable', async () => {
    expect(await info(alex, ws)).toEqual({ engine: null, maxSeconds: 600, maxBytes: 26_214_400 });
    const res = await dictate(alex, ws, WEBM).expect(503);
    expect(res.body.error.code).toBe('dictation_unavailable');
    // An Anthropic key transcribes nothing.
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'anthropic', apiKey: 'sk-ant-test-0000000000' }).expect(201);
    expect((await info(alex, ws)).engine).toBeNull();
  });

  it('transcribes on an OpenAI-compatible provider that lists a transcription model, for any member, unpriced', async () => {
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'openai-compatible', baseUrl: `${providerUrl}/v1`, models: ['whisper-large-v3'] }).expect(201);
    expect((await info(sam, ws)).engine).toBe('server');
    const res = await dictate(sam, ws, WEBM, { language: 'pt-BR', seconds: '39.5' }).expect(200);
    expect(res.body).toEqual({ text: 'Send the launch notes to Dana Brooks.', seconds: 40 });
    const call = provider.calls.at(-1)!;
    expect(call.path).toBe('/v1/audio/transcriptions');
    expect(call.authorization).toBeNull();
    expect(call.fields).toEqual({ model: 'whisper-large-v3', response_format: 'json', language: 'pt' });
    // Its own name, never the person's file name.
    expect(call.file).toEqual({ filename: 'dictation.webm', type: 'audio/webm', bytes: WEBM.length });
    const [row] = await rows(ws);
    expect(row).toMatchObject({ user_id: sam.userId, status: 'finished', priced: false, spent_cents: '0.0000', held_cents: '0.0000', seconds: '40.00', model: { provider: 'openai-compatible', id: 'whisper-large-v3' } });
    expect(row!.settled_at).not.toBeNull();
    // Nothing of the recording or its text is kept.
    expect(Object.keys(row!).sort()).toEqual(['cost_cents', 'created_at', 'id', 'included', 'included_day', 'input_tokens', 'model', 'month', 'output_tokens', 'priced', 'seconds', 'settled_at', 'spent_cents', 'status', 'user_id', 'workspace_id', 'worst_cents', 'held_cents'].sort());
  });

  it("transcribes on the workspace's own OpenAI key with gpt-transcribe, charged at cost and shown as dictation in usage", async () => {
    await alex.agent.post(`/v1/workspaces/${ws}/model-providers`).send({ provider: 'openai', baseUrl: `${providerUrl}/v1`, apiKey: 'sk-own-test-0000000000' }).expect(201);
    const res = await dictate(alex, ws, wav(2)).expect(200);
    expect(res.body.text).toBe('Send the launch notes to Dana Brooks.');
    const call = provider.calls.at(-1)!;
    expect(call.authorization).toBe('Bearer sk-own-test-0000000000');
    expect(call.fields).toEqual({ model: 'gpt-transcribe', response_format: 'json' });
    expect(call.file).toMatchObject({ filename: 'dictation.wav', type: 'audio/wav' });
    const row = (await rows(ws)).at(-1)!;
    // 40 seconds at $0.0045 a minute: 0.3 cents, held at ten minutes' 4.5 cents until it settled.
    expect(row).toMatchObject({ user_id: alex.userId, status: 'finished', priced: true, worst_cents: '4.5000', held_cents: '0.0000', spent_cents: '0.3000', cost_cents: '0.3000', model: { provider: 'openai', id: 'gpt-transcribe' } });
    const usage = (await alex.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body as Json;
    expect(usage.dictation).toEqual({ count: 2, costCents: 0.3, heldCents: 0, inputTokens: 0, outputTokens: 0, seconds: 80 });
    expect(usage.totals.costCents).toBeCloseTo(0.3, 4);
    // A member sees their own.
    expect(((await sam.agent.get(`/v1/workspaces/${ws}/usage`).expect(200)).body as Json).dictation).toMatchObject({ count: 1, seconds: 40 });
  });

  it('answers nothing_heard for an empty transcript, and never passes on a refused key', async () => {
    const empty = await dictate(alex, ws, WEBM, { language: 'xx' }).expect(422);
    expect(empty.body.error.code).toBe('nothing_heard');
    expect((await rows(ws)).at(-1)).toMatchObject({ status: 'finished', spent_cents: '0.0150' });

    const other = await alex.agent.post(`/v1/workspaces/${bare}/model-providers`).send({ provider: 'openai', baseUrl: `${providerUrl}/v1`, apiKey: 'sk-refused-0000000000' }).expect(201);
    const refused = await dictate(alex, bare, WEBM).expect(502);
    expect(refused.body.error).toMatchObject({ code: 'transcription_failed', message: "OpenAI refused the workspace's key. An owner or admin can check it in Settings › Models." });
    expect(JSON.stringify(refused.body)).not.toContain('sk-refused');
    expect((await rows(bare)).at(-1)).toMatchObject({ status: 'failed', spent_cents: '0.0000', held_cents: '0.0000' });
    await alex.agent.delete(`/v1/workspaces/${bare}/model-providers/${other.body.id}`).expect(204);
  });

  it('refuses what it can’t take: a non-member, no form, other audio, a bad language, too long, too large', async () => {
    const stranger = await signUpWith(t, 'Riley Hayes', `riley.${Date.now()}@globex.example`);
    expect([403, 404]).toContain((await stranger.agent.get(`/v1/workspaces/${ws}/dictation`)).status);
    expect([403, 404]).toContain((await dictate(stranger, ws, WEBM)).status);
    const before = (await rows(ws)).length;
    expect((await alex.agent.post(`/v1/workspaces/${ws}/dictation`).send({ audio: 'hello' }).expect(400)).body.error.code).toBe('invalid');
    expect((await dictate(alex, ws, Buffer.from('%PDF-1.7 this is not a recording')).expect(400)).body.error.message).toBe('Send the recording as WebM, Ogg, MP4 or WAV audio.');
    await dictate(alex, ws, WEBM, { language: 'english please' }).expect(400);
    expect((await dictate(alex, ws, WEBM, { seconds: '700' }).expect(413)).body.error.code).toBe('too_large');
    expect((await dictate(alex, ws, wav(605)).expect(413)).body.error.code).toBe('too_large');
    const huge = Buffer.concat([WEBM, Buffer.alloc(25 * 1024 * 1024 + 80 * 1024)]);
    const tooBig = await dictate(alex, ws, huge).catch((error: Json) => error.response ?? { status: 0 });
    // The API answers 413 as soon as the body passes the limit; the client may still be sending.
    expect([0, 413]).toContain(tooBig.status);
    expect((await rows(ws)).length).toBe(before);
  });

  it('lets a workspace add speech providers as it adds model providers, never as a model provider', async () => {
    const add = (provider: string, extra: Json = {}) => alex.agent.post(`/v1/workspaces/${studio}/model-providers`).send({ provider, apiKey: `${provider}-test-key-0000000000`, baseUrl: speechUrl, ...extra });
    const deepgram = (await add('deepgram').expect(201)).body as Json;
    expect(deepgram).toMatchObject({ provider: 'deepgram', label: expect.stringContaining('Deepgram'), models: [], hasKey: true, isDefault: false });
    expect(JSON.stringify(deepgram)).not.toContain('deepgram-test-key');
    await add('assemblyai').expect(201);
    await add('elevenlabs').expect(201);
    // A key is required, and a speech provider serves no models.
    await alex.agent.post(`/v1/workspaces/${studio}/model-providers`).send({ provider: 'elevenlabs' }).expect(400);
    await add('deepgram', { models: ['nova-3'] }).expect(400);
    // Only owners and admins add them.
    await sam.agent.post(`/v1/workspaces/${studio}/model-providers`).send({ provider: 'deepgram', apiKey: 'deepgram-test-key-1111111111' }).expect(403);
    // Settings' model providers list doesn't show them, and runs' models don't change.
    expect((await alex.agent.get(`/v1/workspaces/${studio}/model-providers`).expect(200)).body).toEqual([]);
    const engines = (await sam.agent.get(`/v1/workspaces/${studio}/dictation/engines`).expect(200)).body as Json;
    expect(engines.engines.map((engine: Json) => [engine.provider, engine.model.id, engine.dollarsPerMinute])).toEqual([
      ['elevenlabs', 'scribe_v3', expect.closeTo(0.2 / 60, 12)],
      ['assemblyai', 'assemblyai-stt-3-7', 0.0035],
      ['deepgram', 'nova-3', 0.0043],
    ]);
    expect(engines).toMatchObject({ pick: null, active: { label: expect.stringContaining('ElevenLabs'), cloud: false }, canPick: false });
    expect(JSON.stringify(engines)).not.toContain('test-key');
  });

  it('transcribes on the best engine the workspace has, falls back when it is out, and on the one it picked', async () => {
    const res = await dictate(sam, studio, WEBM, { language: 'de', seconds: '6' }).expect(200);
    expect(res.body).toEqual({ text: 'From ElevenLabs.', seconds: 6 });
    const call = speech.calls.at(-1)!;
    expect(call).toMatchObject({ method: 'POST', path: '/v1/speech-to-text', auth: 'elevenlabs-test-key-0000000000' });
    expect(call.body).toContain('name="model_id"\r\n\r\nscribe_v3');
    expect(call.body).toContain('name="language_code"\r\n\r\nde');
    expect((await rows(studio)).at(-1)).toMatchObject({ status: 'finished', model: { provider: 'elevenlabs', id: 'scribe_v3' }, seconds: '6.00', held_cents: '0.0000' });

    // ElevenLabs out: AssemblyAI answers, uploads, polls and deletes, and is charged at its own price.
    speech.state.elevenLabsDown = true;
    const before = speech.calls.length;
    expect((await dictate(sam, studio, WEBM).expect(200)).body).toEqual({ text: 'From AssemblyAI.', seconds: 5 });
    expect(speech.calls.slice(before).map((one) => `${one.method} ${one.path.split('?')[0]}`)).toEqual([
      'POST /v1/speech-to-text',
      'POST /v2/upload',
      'POST /v2/transcript',
      'GET /v2/transcript/tr_1',
      'DELETE /v2/transcript/tr_1',
    ]);
    expect(JSON.parse(speech.calls.find((one) => one.path === '/v2/transcript')!.body)).toEqual({ audio_url: 'https://cdn.assemblyai.example/upload/u1', speech_models: ['assemblyai-stt-3-7', 'universal-2'], language_detection: true });
    // 5 seconds at $0.21 an hour.
    expect((await rows(studio)).at(-1)).toMatchObject({ status: 'finished', model: { provider: 'assemblyai', id: 'assemblyai-stt-3-7' }, spent_cents: '0.0292' });
    speech.state.elevenLabsDown = false;

    // Only owners and admins pick; a pick goes first.
    const engines = (await alex.agent.get(`/v1/workspaces/${studio}/dictation/engines`).expect(200)).body as Json;
    const deepgram = engines.engines.find((engine: Json) => engine.provider === 'deepgram').id as string;
    await sam.agent.put(`/v1/workspaces/${studio}/dictation/engine`).send({ engine: deepgram }).expect(403);
    await alex.agent.put(`/v1/workspaces/${studio}/dictation/engine`).send({ engine: '00000000-0000-4000-8000-000000000000' }).expect(400);
    const picked = (await alex.agent.put(`/v1/workspaces/${studio}/dictation/engine`).send({ engine: deepgram }).expect(200)).body as Json;
    expect(picked).toMatchObject({ pick: deepgram, active: { id: deepgram }, canPick: true });
    expect((await dictate(sam, studio, WEBM, { language: 'auto' }).expect(200)).body).toEqual({ text: 'From Deepgram.', seconds: 9 });
    const listened = speech.calls.at(-1)!;
    expect(listened).toMatchObject({ method: 'POST', auth: 'Token deepgram-test-key-0000000000', type: 'audio/webm', bytes: WEBM.length });
    expect(listened.path).toBe('/v1/listen?model=nova-3&smart_format=true&punctuate=true&detect_language=true');

    // Removing the picked provider clears the pick.
    await alex.agent.delete(`/v1/workspaces/${studio}/model-providers/${deepgram}`).expect(204);
    expect(((await alex.agent.get(`/v1/workspaces/${studio}/dictation/engines`).expect(200)).body as Json).pick).toBeNull();
  });

  it("transcribes through Otterflo Cloud's gateway for a workspace with no provider of its own, charged as the gateway said", async () => {
    expect((await info(alex, bare)).engine).toBeNull();
    await linkWithKey(admin);
    expect((await info(alex, bare)).engine).toBe('server');
    const res = await dictate(alex, bare, WEBM, { seconds: '8' }).expect(200);
    expect(res.body).toEqual({ text: 'Ship the release on Friday.', seconds: 8 });
    const call = gateway.calls.at(-1)!;
    expect(call.path).toBe('/openai/v1/audio/transcriptions');
    expect(call.fields).toEqual({ model: 'otterflo-dictation', response_format: 'json' });
    // One token for the recording, its worst case as its limit, revoked once it ended.
    const token = [...(models.fake.tokens as Map<string, Json>).values()].at(-1)!;
    expect(token).toMatchObject({ models: ['otterflo-dictation'], maxCostCents: 5, revoked: true, web: false });
    expect((await rows(bare)).at(-1)).toMatchObject({ status: 'finished', spent_cents: '0.0600', cost_cents: '0.0600', model: { provider: 'otterflo', id: 'otterflo-dictation' } });
  });

  it("goes back to the browser's speech recognition when the gateway says dictation isn't set up", async () => {
    gatewayMode = 'off';
    const res = await dictate(alex, bare, WEBM).expect(503);
    expect(res.body.error).toMatchObject({ code: 'dictation_unavailable', message: "Dictation isn't set up on Otterflo Cloud yet. Nothing was charged." });
    expect((await rows(bare)).at(-1)).toMatchObject({ status: 'failed', spent_cents: '0.0000', held_cents: '0.0000' });
    expect((await info(alex, bare)).engine).toBeNull();
    // A workspace with its own key is unaffected.
    expect((await info(alex, ws)).engine).toBe('server');
  });
});
