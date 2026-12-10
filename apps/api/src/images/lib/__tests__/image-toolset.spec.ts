import { describe, expect, it } from 'vitest';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { ActionDone } from '../../../runs/lib/action-notices.js';
import type { Effort } from '../../../runs/lib/effort.js';
import { ModelHttpError, type postStream } from '../../../search-answers/lib/model-http.js';
import { imageWorstCase } from '../image-cost.js';
import { imageModel } from '../image-models.js';
import { createImageToolset, type ImageCandidate, type ImagePlaces, type ImageRoute, type ImageToolsetOptions, type ImageWriter } from '../image-toolset.js';
import { TINY_PNG } from './fixtures.js';

// A fake Google image provider: it answers the calls it is given, and keeps what it was sent. No
// real provider is ever called.
type Answer = { status: number; body: unknown; headers?: Record<string, string> } | Error;
function fakeProvider(answers: Answer[]) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const post: typeof postStream = async (url, headers, body) => {
    calls.push({ url, headers, body: JSON.parse(body) as Record<string, unknown> });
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
  };
  return { post, calls };
}

/** Otterflo Cloud's kept-alive answer: newlines while Google worked, then the envelope. */
const keptAlive = (status: number, body: unknown, charged: 'none' | 'used' | 'worst', micros: number) => ({
  status: 200,
  headers: { 'x-otterflo-keepalive': '1', 'content-type': 'application/json' },
  body: `\n\n\n${JSON.stringify({ status, charged, chargedMicros: micros, body })}`,
});

/** A made image, as Google answers it: some words, the image, and what it used. */
const made = (data = TINY_PNG.toString('base64')) => ({
  status: 200,
  body: {
    id: 'int_1',
    status: 'completed',
    steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Here is the image.' }, { type: 'image', mime_type: 'image/png', data }] }],
    usage: { total_input_tokens: 120, total_output_tokens: 1150, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }], total_thought_tokens: 200, total_tokens: 1470 },
  },
});
const refused = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });

const candidate = (id: string): ImageCandidate => {
  const model = imageModel('google', id)!;
  return { model: { provider: 'google', id, name: model.name }, rates: model.rates, limits: { imageTokens: model.imageTokens, maxOutputTokens: model.maxOutputTokens } };
};

/** Files in memory, as the caller writes them. */
function memoryFiles(start: Record<string, Buffer> = {}) {
  const files = new Map<string, { id: string; version: number; bytes: Buffer; mediaType: string }>();
  let next = 0;
  const id = () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;
  for (const [path, bytes] of Object.entries(start)) files.set(path, { id: id(), version: 1, bytes, mediaType: 'image/png' });
  const writer: ImageWriter = {
    nodeAt: async (path) => {
      const file = files.get(path);
      if (file) return { id: file.id, kind: 'file', version: file.version };
      return [...files.keys()].some((each) => each.startsWith(`${path}/`)) ? { id: 'folder', kind: 'folder' } : null;
    },
    writeFile: async ({ path, content, mediaType }) => {
      const file = files.get(path);
      if (file) {
        file.version += 1;
        file.bytes = Buffer.from(content);
        return { path, version: file.version, size: content.length, created: false, url: `https://app.acme.example/w/acme/files/${file.id}` };
      }
      const made = { id: id(), version: 1, bytes: Buffer.from(content), mediaType };
      files.set(path, made);
      return { path, version: 1, size: content.length, created: true, url: `https://app.acme.example/w/acme/files/${made.id}` };
    },
  };
  return { files, writer };
}

interface Setup {
  answers: Answer[];
  candidates?: ImageCandidate[];
  effort?: Effort;
  own?: boolean;
  files?: Record<string, Buffer>;
  refuseWritesUnder?: string;
  seesImages?: boolean;
  design?: ImageToolsetOptions['design'];
  throughCloud?: boolean;
  signal?: AbortSignal;
  /** Why saving in the run's own place would ask first. */
  ownAsks?: string;
  /** What checkWrite refuses, for every saveTo. */
  refuseCheck?: string;
}

function setup(options: Setup) {
  const provider = fakeProvider(options.answers);
  const memory = memoryFiles(options.files);
  const holds: Array<{ id: string; worstCents: number; model: { id: string }; size: string; included: boolean }> = [];
  const settles: Array<Record<string, unknown>> = [];
  const notices: ActionDone[] = [];
  const opened: Array<{ models: string[]; worstCents: number }> = [];
  let released = 0;
  const route: ImageRoute = {
    label: options.throughCloud ? 'Otterflo Cloud' : 'Google',
    candidates: options.candidates ?? [candidate('gemini-nano-banana-3'), candidate('gemini-nano-banana-2.1')],
    included: false,
    throughCloud: !!options.throughCloud,
    allowPrivate: true,
    open: async (call) => {
      opened.push({ models: call.models, worstCents: call.worstCents });
      return { baseUrl: 'https://generativelanguage.googleapis.com', apiKey: 'test-google-key', release: async () => void released++ };
    },
  };
  const named: ImageWriter = {
    nodeAt: memory.writer.nodeAt,
    writeFile: async (input) => {
      if (options.refuseWritesUnder && input.path.startsWith(options.refuseWritesUnder)) throw new ToolError(`This run can't write in ${options.refuseWritesUnder}.`);
      return memory.writer.writeFile(input);
    },
    checkWrite: async () => {
      if (options.refuseCheck) throw new ToolError(options.refuseCheck);
    },
  };
  const places: ImagePlaces = {
    read: async (path) => {
      const file = memory.files.get(path);
      if (!file) throw new ToolError(`No file at ${path}.`);
      return { path, bytes: file.bytes };
    },
    named,
    own: options.own === false ? null : async () => ({ folder: '/Marketing/Projects/Spring launch', writer: memory.writer, chatFiles: false }),
    ...(options.ownAsks ? { ownAsks: async () => options.ownAsks! } : {}),
  };
  const problems: string[] = [];
  const toolset = createImageToolset({
    route: async () => route,
    effort: async () => options.effort ?? 'medium',
    places,
    spend: {
      hold: async (call) => {
        holds.push(call);
        return { settle: async (outcome) => void settles.push({ id: call.id, ...outcome }) };
      },
    },
    design: options.design ?? null,
    limitRate: async () => undefined,
    notice: (notice) => notices.push(notice),
    seesImages: options.seesImages ?? true,
    newId: () => '11111111-2222-4333-8444-555555555555',
    now: () => new Date('2026-12-09T18:42:07.000Z'),
    post: provider.post,
    onProblem: (message) => void problems.push(message),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  return { toolset, provider, memory, holds, settles, notices, opened, problems, released: () => released };
}

const answerOf = (result: CallToolResult) => JSON.parse((result.content[0] as { text: string }).text) as Record<string, unknown>;
const nb3Worst = (size: '1K' | '2K' | '4K', promptBytes: number, references = 0) => {
  const nb3 = candidate('gemini-nano-banana-3');
  return imageWorstCase(nb3.rates, nb3.limits, { promptBytes, references, size }).cents;
};

describe('generate_image (contracts/model-routing.md, "Images")', () => {
  it("makes the image at the effort's size on the best model, saves it in the run's folder, and answers with it", async () => {
    const t = setup({ answers: [made()], effort: 'high' });
    const prompt = 'A watercolor otter holding a coffee mug, warm morning light';
    const result = await t.toolset.generate({ prompt, aspect: '16:9' });

    // The call: Nano Banana 3, a 2K PNG at 16:9, the key in Google's header.
    expect(t.provider.calls).toHaveLength(1);
    expect(t.provider.calls[0]!.headers['x-goog-api-key']).toBe('test-google-key');
    expect(t.provider.calls[0]!.body).toMatchObject({ model: 'gemini-nano-banana-3', response_format: { type: 'image', mime_type: 'image/png', image_size: '2K', aspect_ratio: '16:9' }, store: false });
    expect(t.provider.calls[0]!.body).not.toHaveProperty('generation_config');
    // Held: the worst case of the dearest model it might try; charged what the answer used, on the model that answered.
    expect(t.holds).toEqual([{ id: '11111111-2222-4333-8444-555555555555', model: { provider: 'google', id: 'gemini-nano-banana-3', name: 'Nano Banana 3' }, size: '2K', worstCents: nb3Worst('2K', Buffer.byteLength(prompt)), included: false }]);
    expect(t.opened).toEqual([{ models: ['gemini-nano-banana-3', 'gemini-nano-banana-2.1'], worstCents: nb3Worst('2K', Buffer.byteLength(prompt)) }]);
    expect(t.released()).toBe(1);
    expect(t.settles).toHaveLength(1);
    expect(t.settles[0]).toMatchObject({ status: 'finished', usage: { inputTokens: 120, imageTokens: 1120, textTokens: 230 }, model: { id: 'gemini-nano-banana-3' } });
    expect(t.settles[0]!.chargeCents as number).toBeCloseTo(3.5505, 6);

    // Saved as a new file in the run's folder, under a new name.
    const path = '/Marketing/Projects/Spring launch/Image 2026-12-09 at 18.42.07.png';
    expect(t.memory.files.get(path)?.bytes.equals(TINY_PNG)).toBe(true);
    const answer = answerOf(result);
    expect(answer).toMatchObject({ path, version: 1, created: true, size: '2K', width: 1, height: 1, bytes: TINY_PNG.length, model: { provider: 'google', id: 'gemini-nano-banana-3', name: 'Nano Banana 3' }, costCents: 3.55 });
    expect(String(answer.url)).toMatch(/^https:\/\/app\.acme\.example\//);
    // The image itself, for a model that sees images.
    expect(result.content[1]).toEqual({ type: 'image', data: TINY_PNG.toString('base64'), mimeType: 'image/png' });
    // "Generated … · Undo" in the run, with what its preview reads.
    expect(t.notices).toEqual([
      {
        tool: 'generate_image',
        text: 'Generated Image 2026-12-09 at 18.42.07.png',
        path,
        undo: { kind: 'delete', nodeId: expect.any(String) },
        image: { nodeId: expect.any(String), mediaType: 'image/png', size: TINY_PNG.length, width: 1, height: 1 },
      },
    ]);
  });

  it('sizes 1K at Low and Medium and 4K at Max and Ultra, thinking minimally at Low and at high from Extra high, never past the default through the cloud', async () => {
    const low = setup({ answers: [made()], effort: 'low' });
    await low.toolset.generate({ prompt: 'A logo' });
    expect(low.provider.calls[0]!.body).toMatchObject({ response_format: { image_size: '1K' }, generation_config: { thinking_level: 'minimal' } });
    const ultra = setup({ answers: [made()], effort: 'ultra' });
    await ultra.toolset.generate({ prompt: 'A logo' });
    expect(ultra.provider.calls[0]!.body).toMatchObject({ response_format: { image_size: '4K' }, generation_config: { thinking_level: 'high' } });
    const cloud = setup({ answers: [made()], effort: 'ultra', throughCloud: true });
    await cloud.toolset.generate({ prompt: 'A logo', size: '1K' });
    expect(cloud.provider.calls[0]!.body).toMatchObject({ response_format: { image_size: '1K' } });
    expect(cloud.provider.calls[0]!.body).not.toHaveProperty('generation_config');
  });

  it('saves at saveTo as a new version of a file there, its Undo restoring the version it replaced', async () => {
    const t = setup({ answers: [made()], files: { '/Marketing/hero.png': Buffer.from('old') } });
    const result = await t.toolset.generate({ prompt: 'A hero image', saveTo: 'Marketing/hero.png' });
    expect(answerOf(result)).toMatchObject({ path: '/Marketing/hero.png', version: 2, created: false });
    expect(t.notices[0]).toMatchObject({ text: 'Generated hero.png', undo: { kind: 'restore', version: 1 } });
  });

  it('sends the references inline, first, as the caller read them', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const t = setup({ answers: [made()], files: { '/Marketing/brand/logo.png': TINY_PNG, '/Marketing/brand/photo.jpg': jpeg } });
    const prompt = 'The logo on a mug';
    await t.toolset.generate({ prompt, references: ['/Marketing/brand/logo.png', '/Marketing/brand/photo.jpg'] });
    expect(t.provider.calls[0]!.body.input).toEqual([
      { type: 'image', mime_type: 'image/png', data: TINY_PNG.toString('base64') },
      { type: 'image', mime_type: 'image/jpeg', data: jpeg.toString('base64') },
      { type: 'text', text: prompt },
    ]);
    expect(t.holds[0]!.worstCents).toBeCloseTo(nb3Worst('1K', Buffer.byteLength(prompt), 2), 6);
  });

  it('refuses, before anything is held, references it cannot use and a place it cannot save', async () => {
    const t = setup({ answers: [], files: { '/General/notes.md': Buffer.from('# Notes') } });
    await expect(t.toolset.generate({ prompt: 'x', references: ['/General/notes.md'] })).rejects.toThrow("/General/notes.md isn't a PNG, JPEG or WebP image, so it can't be a reference.");
    await expect(t.toolset.generate({ prompt: 'x', references: ['/General/missing.png'] })).rejects.toThrow('No file at /General/missing.png.');
    await expect(t.toolset.generate({ prompt: 'x', references: ['/a/1.png', '/a/2.png', '/a/3.png', '/a/4.png', '/a/5.png'] })).rejects.toThrow('Give at most 4 reference images.');
    await expect(t.toolset.generate({ prompt: 'x', saveTo: '/Marketing/hero.jpg' })).rejects.toThrow('saveTo is a file path ending in .png');
    await expect(t.toolset.generate({ prompt: '   ' })).rejects.toThrow('Describe the image to make in prompt.');
    // Outside a run there is no folder of its own: saveTo is needed.
    const outside = setup({ answers: [], own: false });
    await expect(outside.toolset.generate({ prompt: 'x' })).rejects.toThrow('Say where to save the image with saveTo');
    expect([...t.holds, ...outside.holds]).toEqual([]);
    expect(t.provider.calls).toEqual([]);
  });

  it("says Google's safety block plainly, charges nothing, and doesn't try another model", async () => {
    const t = setup({ answers: [refused(400, 'image_safety', 'Safety violations blocked image generation.')] });
    await expect(t.toolset.generate({ prompt: 'x' })).rejects.toThrow(
      'Google declined to make this image: Safety violations blocked image generation. Change the prompt or the reference images, then try again. Nothing was charged.',
    );
    expect(t.provider.calls).toHaveLength(1);
    expect(t.settles).toEqual([expect.objectContaining({ status: 'failed', chargeCents: 0, model: null })]);
    expect(t.memory.files.size).toBe(0);
    expect(t.notices).toEqual([]);
  });

  it('tries the next model of the class when the first is overloaded, under the same hold, charged on the one that answered', async () => {
    const t = setup({ answers: [refused(503, 'service_unavailable', 'The model is overloaded.'), made()] });
    const result = await t.toolset.generate({ prompt: 'A lighthouse at dusk' });
    expect(t.provider.calls.map((call) => call.body.model)).toEqual(['gemini-nano-banana-3', 'gemini-nano-banana-2.1']);
    expect(t.holds).toHaveLength(1);
    expect(t.settles).toEqual([expect.objectContaining({ status: 'finished', model: expect.objectContaining({ id: 'gemini-nano-banana-2.1' }) })]);
    expect(answerOf(result).model).toEqual({ provider: 'google', id: 'gemini-nano-banana-2.1', name: 'Nano Banana 2.1' });
    // The last model overloaded too: a plain error, nothing charged.
    const both = setup({ answers: [refused(503, 'service_unavailable', 'Overloaded.'), refused(429, 'rate_limit_exceeded', 'Slow down.')] });
    await expect(both.toolset.generate({ prompt: 'x' })).rejects.toThrow("Google couldn't make the image now (429): Slow down.");
    expect(both.settles).toEqual([expect.objectContaining({ status: 'failed', chargeCents: 0 })]);
  });

  it('charges what an answer without an image used, and the worst case for a call cut after it went out', async () => {
    const words = { status: 200, body: { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: "I can't draw that." }] }], usage: { total_input_tokens: 50, total_output_tokens: 10 } } };
    const t = setup({ answers: [words] });
    await expect(t.toolset.generate({ prompt: 'x' })).rejects.toThrow('The model answered without an image: "I can\'t draw that." Describe the image another way and try again.');
    expect(t.settles[0]!.chargeCents as number).toBeCloseTo((50 * 1.5 + 10 * 7.5) / 10_000, 6);

    const cut = setup({ answers: [new ModelHttpError('unreachable', 'reset', true)] });
    await expect(cut.toolset.generate({ prompt: 'x' })).rejects.toThrow("Google's answer couldn't be read");
    expect(cut.settles).toEqual([expect.objectContaining({ status: 'failed', chargeCents: nb3Worst('1K', 1), costCents: null })]);

    // Never connected: Google never saw it.
    const down = setup({ answers: [new ModelHttpError('unreachable', 'refused', false)] });
    await expect(down.toolset.generate({ prompt: 'x' })).rejects.toThrow("Google can't be reached right now.");
    expect(down.settles).toEqual([expect.objectContaining({ chargeCents: 0 })]);
  });

  it("stops when the agent hangs up, charged its worst case: Google finishes a call that isn't streamed", async () => {
    const hangUp = new AbortController();
    const settles: Array<Record<string, unknown>> = [];
    const toolset = createImageToolset({
      route: async () => ({
        label: 'Google',
        candidates: [candidate('gemini-nano-banana-3')],
        included: false,
        throughCloud: false,
        allowPrivate: true,
        open: async () => ({ baseUrl: 'https://generativelanguage.googleapis.com', apiKey: 'test-google-key', release: async () => undefined }),
      }),
      effort: async () => 'medium',
      places: { read: async () => ({ path: '', bytes: Buffer.alloc(0) }), named: memoryFiles().writer, own: async () => ({ folder: '/General', writer: memoryFiles().writer, chatFiles: false }) },
      spend: { hold: async () => ({ settle: async (outcome) => void settles.push({ ...outcome }) }) },
      design: null,
      limitRate: async () => undefined,
      seesImages: true,
      signal: hangUp.signal,
      newId: () => '11111111-2222-4333-8444-555555555555',
      // A call that never answers until it is aborted.
      post: (_url, _headers, _body, options) =>
        new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new ModelHttpError('aborted', 'The answer was canceled.')), { once: true })),
    });
    const pending = toolset.generate({ prompt: 'x' });
    setTimeout(() => hangUp.abort(), 5);
    await expect(pending).rejects.toThrow('The call stopped: the agent hung up.');
    expect(settles).toEqual([expect.objectContaining({ status: 'canceled', chargeCents: nb3Worst('1K', 1) })]);
  });

  it("keeps a made image at the run's own place when saveTo is refused, and says so", async () => {
    const t = setup({ answers: [made()], refuseWritesUnder: '/Finance' });
    const result = await t.toolset.generate({ prompt: 'A chart-free cover image', saveTo: '/Finance/cover.png' });
    const answer = answerOf(result);
    expect(answer.path).toBe('/Marketing/Projects/Spring launch/Image 2026-12-09 at 18.42.07.png');
    expect(answer.note).toContain("It couldn't be saved at /Finance/cover.png (This run can't write in /Finance.)");
  });

  it('never replaces a file with an image the agent did not place', async () => {
    const taken = '/Marketing/Projects/Spring launch/Image 2026-12-09 at 18.42.07.png';
    const t = setup({ answers: [made()], files: { [taken]: Buffer.from('mine') } });
    const answer = answerOf(await t.toolset.generate({ prompt: 'x' }));
    expect(answer.path).toBe('/Marketing/Projects/Spring launch/Image 2026-12-09 at 18.42.07 2.png');
    expect(t.memory.files.get(taken)?.bytes.toString()).toBe('mine');
  });

  it("adds the image to a design through design_add_asset's work, only where its rule is Allowed", async () => {
    const added: unknown[] = [];
    const ruled: Array<{ path: string; call: unknown }> = [];
    const design = (rule: 'allowed' | 'ask' | 'off', refusal?: string): ImageToolsetOptions['design'] => ({
      pathOf: async (designId) => (designId === '/Marketing/Spring launch/Social posts' ? designId : '/Marketing/Spring launch/Social posts'),
      rule: async (path, call) => {
        ruled.push({ path, call });
        return { rule, ...(refusal ? { refusal } : {}) };
      },
      addAsset: async (input) => {
        added.push(input);
        return { src: `../assets/${input.name}`, name: input.name };
      },
    });
    const allowed = setup({ answers: [made()], design: design('allowed') });
    const input = { prompt: 'x', saveTo: '/Marketing/hero.png', designId: '/Marketing/Spring launch/Social posts' };
    const answer = answerOf(await allowed.toolset.generate(input));
    expect(added).toEqual([{ path: '/Marketing/Spring launch/Social posts', name: 'hero.png', from: '/Marketing/hero.png' }]);
    expect(answer.designAsset).toEqual({ src: '../assets/hero.png', name: 'hero.png' });
    // Ruled for the design's path, with the call itself: a card its person answered for this call counts.
    expect(ruled[0]).toEqual({ path: '/Marketing/Spring launch/Social posts', call: input });
    expect(ruled[0]!.call).toBe(input);

    const asks = setup({ answers: [made()], design: design('ask') });
    const asked = answerOf(await asks.toolset.generate({ prompt: 'x', saveTo: '/Marketing/hero.png', designId: '4f0e2a77-1b2c-4d3e-8f90-123456789abc' }));
    expect(asked.designAsset).toBeUndefined();
    expect(asked.note).toBe('Not added to /Marketing/Spring launch/Social posts: adding an image there asks first here. Add it with design_add_asset, from /Marketing/hero.png.');
    // A per-call check's refusal, in its own words.
    const refused = setup({ answers: [made()], design: design('off', 'This helper may change only /Marketing/copy.') });
    const off = answerOf(await refused.toolset.generate({ prompt: 'x', saveTo: '/Marketing/hero.png', designId: '/Marketing/Spring launch/Social posts' }));
    expect(off.note).toBe('Not added to /Marketing/Spring launch/Social posts: This helper may change only /Marketing/copy.');
    expect(added).toHaveLength(1);
  });

  it("never keeps an image in the run's own place when saving there would ask first", async () => {
    const asks = "This run read Sam Taylor's own Gmail (sam@acme.example). Saving an image in the task's folder would show it to everyone who can open it.";
    const t = setup({ answers: [made()], refuseWritesUnder: '/Private', ownAsks: asks });
    await expect(t.toolset.generate({ prompt: 'A cover', saveTo: '/Private/cover.png' })).rejects.toThrow(
      `The image was made (it cost $0.04) but couldn't be saved: It couldn't be saved at /Private/cover.png (This run can't write in /Private.), and it wasn't kept in the run's own place either, since that asks first: ${asks}`,
    );
    expect(t.memory.files.size).toBe(0);
    expect(t.notices).toEqual([]);
    // Made and paid for: charged as it was.
    expect(t.settles).toEqual([expect.objectContaining({ status: 'finished' })]);
  });

  it('checks saveTo before anything is held or sent', async () => {
    const t = setup({ answers: [made()], refuseCheck: "You don't have access to /Private." });
    await expect(t.toolset.generate({ prompt: 'x', saveTo: '/Private/cover.png' })).rejects.toThrow("You don't have access to /Private.");
    expect(t.holds).toEqual([]);
    expect(t.provider.calls).toEqual([]);
  });

  it('saves a JPEG beside saveTo under a free name, never over a file its rules were not checked for', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const t = setup({ answers: [made(jpeg.toString('base64'))], files: { '/Marketing/hero.jpg': Buffer.from('someone else') } });
    const answer = answerOf(await t.toolset.generate({ prompt: 'x', saveTo: '/Marketing/hero.png' }));
    expect(answer.path).toBe('/Marketing/hero 2.jpg');
    expect(answer.note).toBe('The model made a JPEG, so it was saved as hero 2.jpg.');
    expect(t.memory.files.get('/Marketing/hero.jpg')?.bytes.toString()).toBe('someone else');
  });

  it("never passes a key on in Google's words: fixed words for a refused key, and every key taken out of the rest", async () => {
    const key = 'AIzaSyA-1234567890abcdefghijklmnopqrs';
    const suspended = setup({ answers: [refused(403, 'PERMISSION_DENIED', `Consumer 'api_key:${key}' has been suspended.`)] });
    const error = await suspended.toolset.generate({ prompt: 'x' }).catch((e: unknown) => e as Error);
    expect(error.message).toBe('Google refused the key this workspace uses for images. An owner or admin can check it in Settings › Models.');
    // Any other error: key-shaped text, the key in use and project numbers come out.
    const other = setup({ answers: [refused(400, 'invalid_argument', `Key test-google-key or ${key} isn't valid for project 123456789012.`)] });
    await expect(other.toolset.generate({ prompt: 'x' })).rejects.toThrow("The call to Google failed: Key [redacted] or [redacted] isn't valid for project [redacted].");
    const cut = setup({ answers: [new ModelHttpError('unreachable', 'reset while sending test-google-key', true)] });
    const failed = await cut.toolset.generate({ prompt: 'x' }).catch((e: unknown) => e as Error);
    expect(failed.message).not.toContain('test-google-key');
    expect(failed.message).toContain('[redacted]');
  });

  it("charges what Otterflo Cloud's gateway says it charged, and keeps the call alive past the edge", async () => {
    // Its answer's headers: what it charged, in micro-dollars.
    const plain = setup({ answers: [{ ...made(), headers: { 'x-otterflo-charged': 'used', 'x-otterflo-charged-micros': '40000' } }], throughCloud: true });
    await plain.toolset.generate({ prompt: 'x' });
    expect(plain.provider.calls[0]!.headers['x-otterflo-keepalive']).toBe('1');
    expect(plain.settles[0]).toMatchObject({ status: 'finished', chargeCents: 4, costCents: 4 });

    // A kept-alive answer: newlines while Google worked, then the envelope.
    const kept = setup({ answers: [keptAlive(200, made().body, 'used', 41_000)], throughCloud: true });
    const answer = answerOf(await kept.toolset.generate({ prompt: 'x', saveTo: '/Marketing/hero.png' }));
    expect(answer).toMatchObject({ path: '/Marketing/hero.png', costCents: 4.1 });
    expect(kept.settles[0]).toMatchObject({ status: 'finished', chargeCents: 4.1 });

    // Google's refusal in the envelope: its words, nothing charged.
    const blocked = setup({ answers: [keptAlive(400, { error: { code: 'image_safety', message: 'Blocked.' } }, 'none', 0)], throughCloud: true });
    await expect(blocked.toolset.generate({ prompt: 'x' })).rejects.toThrow('Otterflo Cloud declined to make this image: Blocked.');
    expect(blocked.settles[0]).toMatchObject({ status: 'failed', chargeCents: 0 });

    // The gateway charged a call Google never finished reading: its worst case, as it said.
    const worst = setup({ answers: [keptAlive(502, { error: { code: 'api_error', message: "Google's answer couldn't be passed on." } }, 'worst', 516_700)], throughCloud: true });
    await expect(worst.toolset.generate({ prompt: 'x' })).rejects.toThrow();
    expect(worst.settles[0]!.chargeCents).toBeCloseTo(51.67, 6);
    expect(worst.provider.calls).toHaveLength(1);

    // Google directly: no keep-alive asked.
    const direct = setup({ answers: [made()] });
    await direct.toolset.generate({ prompt: 'x' });
    expect(direct.provider.calls[0]!.headers['x-otterflo-keepalive']).toBeUndefined();
  });

  it("charges the worst case for an edge's failure through the cloud with no word of the charge, and tries no other model", async () => {
    for (const status of [502, 524]) {
      const t = setup({ answers: [refused(status, 'edge', 'A timeout occurred.'), made()], throughCloud: true });
      await expect(t.toolset.generate({ prompt: 'x' })).rejects.toThrow(`Otterflo Cloud couldn't make the image now (${status})`);
      expect(t.provider.calls).toHaveLength(1);
      expect(t.settles).toEqual([expect.objectContaining({ status: 'failed', chargeCents: nb3Worst('1K', 1), costCents: null, model: expect.objectContaining({ id: 'gemini-nano-banana-3' }) })]);
    }
    // Google's own 503, said by the gateway as charging nothing: the next model.
    const busy = setup({ answers: [{ ...refused(503, 'unavailable', 'Overloaded.'), headers: { 'x-otterflo-charged': 'none', 'x-otterflo-charged-micros': '0' } }, made()], throughCloud: true });
    await busy.toolset.generate({ prompt: 'x' });
    expect(busy.provider.calls.map((call) => call.body.model)).toEqual(['gemini-nano-banana-3', 'gemini-nano-banana-2.1']);
  });

  it('says in the log when an answer had no usage and was charged its worst case, never the prompt', async () => {
    const noUsage = { status: 200, body: { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: TINY_PNG.toString('base64') }] }] } };
    const t = setup({ answers: [noUsage] });
    await t.toolset.generate({ prompt: 'A secret launch plan for Acme' });
    expect(t.settles[0]).toMatchObject({ chargeCents: nb3Worst('1K', Buffer.byteLength('A secret launch plan for Acme')) });
    expect(t.problems).toHaveLength(1);
    expect(t.problems[0]).toContain('Image 11111111-2222-4333-8444-555555555555: gemini-nano-banana-3');
    expect(t.problems[0]).toContain('no usage');
    expect(t.problems[0]).not.toContain('secret launch plan');
  });

  it("answers the image's details only to a model that can't see images", async () => {
    const t = setup({ answers: [made()], seesImages: false });
    const result = await t.toolset.generate({ prompt: 'x' });
    expect(result.content).toHaveLength(1);
    expect(answerOf(result).note).toBeUndefined();
  });
});
