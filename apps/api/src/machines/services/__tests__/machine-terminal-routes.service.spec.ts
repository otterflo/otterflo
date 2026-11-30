import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import type { RedisService } from '../../../redis/services/redis.service.js';
import { TERMINAL_ENDED, TERMINAL_RESTARTED } from '../../lib/machine-types.js';
import { CLAIM_SCRIPT, machineTerminalKey, RELEASE_SCRIPT, terminalEntryKey } from '../../lib/terminal-routes.js';
import { type ElsewhereTerminal, MachineTerminalRoutesService } from '../machine-terminal-routes.service.js';
import { MachineTerminalsService, type TerminalEvent } from '../machine-terminals.service.js';

const MACHINE = '6f1c3d20-0000-4000-8000-0000000000aa';
const OTHER_MACHINE = '6f1c3d20-0000-4000-8000-0000000000bb';
const ALEX = '6f1c3d20-0000-4000-8000-000000000001';
const SAM = '6f1c3d20-0000-4000-8000-000000000002';

/** Redis as the routes use it: keys, and the two scripts. */
class FakeRedis {
  readonly data = new Map<string, string>();
  async get(key: string) {
    return this.data.get(key) ?? null;
  }
  async del(key: string) {
    return this.data.delete(key) ? 1 : 0;
  }
  async pexpire() {
    return 1;
  }
  async eval(script: string, _keys: number, ...args: Array<string | number>) {
    const [first, second, third, fourth] = args.map(String);
    if (script === CLAIM_SCRIPT) {
      if (this.data.has(first!)) return this.data.get(first!) ?? '-';
      this.data.set(first!, third!);
      this.data.set(second!, fourth!);
      return 'OK';
    }
    if (script === RELEASE_SCRIPT) {
      if (this.data.get(first!) !== second) return 0;
      this.data.delete(first!);
      return 1;
    }
    throw new Error('unknown script');
  }
}

function instance(redis: FakeRedis, url: string) {
  const terminals = new MachineTerminalsService();
  terminals.setSignInReader(async () => 'signed_out');
  const env = { API_INSTANCE_URL: url, API_PUBLIC_URL: 'http://api.otterflo.test', AGENTS_SERVICE_TOKEN: 'service-token' } as Env;
  return { terminals, routes: new MachineTerminalRoutesService({ client: redis } as unknown as RedisService, terminals, env) };
}

const lines = (...events: TerminalEvent[]) => new Response(events.map((event) => `${JSON.stringify(event)}\n`).join('\n'), { status: 200 });
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });

/** Reads a subscription until it ends or closes. */
function collect(subscribe: (listener: (event: TerminalEvent) => void, close: () => void) => () => void) {
  return new Promise<{ events: TerminalEvent[]; closed: boolean }>((resolve) => {
    const events: TerminalEvent[] = [];
    subscribe(
      (event) => {
        events.push(event);
        if (event.type === 'ended') resolve({ events, closed: false });
      },
      () => resolve({ events, closed: true }),
    );
  });
}

describe('sign-in terminals across API instances', () => {
  let redis: FakeRedis;
  let blue: ReturnType<typeof instance>;
  let green: ReturnType<typeof instance>;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    redis = new FakeRedis();
    blue = instance(redis, 'http://otterflo-blue-api-1:4302');
    green = instance(redis, 'http://otterflo-green-api-1:4302/');
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    blue.terminals.onModuleDestroy();
    green.terminals.onModuleDestroy();
    vi.unstubAllGlobals();
  });

  /** Blue opens Alex's terminal; green is the instance the person's next requests reach. */
  async function openOnBlue(): Promise<{ id: string; place: ElsewhereTerminal }> {
    const { id } = await blue.routes.open(MACHINE, ALEX);
    const place = await green.routes.place(MACHINE, id, ALEX);
    if (!place || place.here) throw new Error('expected the terminal on blue');
    return { id, place };
  }

  it('keeps one open terminal per machine across instances, and finds it on the one holding it', async () => {
    const { id, place } = await openOnBlue();
    expect(place.entry).toMatchObject({ url: 'http://otterflo-blue-api-1:4302', machineId: MACHINE, userId: ALEX, instance: blue.routes.instanceId });
    expect(await green.routes.openOf(MACHINE)).toEqual({ id });
    await expect(green.routes.open(MACHINE, ALEX)).rejects.toMatchObject({ code: 'terminal_open', details: { terminalId: id } });
    // Green kept nothing of the one it didn't get.
    expect(green.terminals.openOf(MACHINE)).toBeNull();
    expect(await blue.routes.place(MACHINE, id, ALEX)).toMatchObject({ here: true, id });
    expect(await green.routes.place(MACHINE, id, SAM)).toBeNull();
    expect(await green.routes.place(OTHER_MACHINE, id, ALEX)).toBeNull();
  });

  it("relays the person's stream through the instance holding it, and asks only that one", async () => {
    const { id, place } = await openOnBlue();
    fetchMock.mockResolvedValueOnce(lines({ type: 'output', data: { data: 'UGFzdGUgY29kZQ==' } }, { type: 'ended', data: { reason: 'exited', signIn: 'signed_in' } }));
    const { events, closed } = await collect(await green.routes.stream(place));
    expect(closed).toBe(false);
    expect(events.map((event) => event.type)).toEqual(['output', 'ended']);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`http://otterflo-blue-api-1:4302/internal/machines/${MACHINE}/terminals/${id}/person`);
    expect(init.headers).toEqual({ authorization: 'Bearer service-token', 'x-otterflo-person': ALEX });
  });

  it("closes the person's stream without an end when the stream between instances breaks, so the web app connects again", async () => {
    const { place } = await openOnBlue();
    fetchMock.mockResolvedValueOnce(lines({ type: 'output', data: { data: 'aGk=' } }));
    const { events, closed } = await collect(await green.routes.stream(place));
    expect(closed).toBe(true);
    expect(events.map((event) => event.type)).toEqual(['output']);

    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }));
    await expect(green.routes.stream(place)).rejects.toMatchObject({ status: 404 });
  });

  it('says to start again when the instance holding it stopped, and lets a new sign-in open', async () => {
    const { id, place } = await openOnBlue();
    // Blue went without a word (a crash): nothing listens at its address.
    blue.terminals.discard(id);
    fetchMock.mockRejectedValueOnce(refused());
    const { events } = await collect(await green.routes.stream(place));
    expect(events).toEqual([{ type: 'ended', data: { reason: 'closed', signIn: 'signed_out', message: TERMINAL_RESTARTED } }]);
    expect(redis.data.has(machineTerminalKey(MACHINE))).toBe(false);
    expect(redis.data.has(terminalEntryKey(id))).toBe(false);
    const next = await green.routes.open(MACHINE, ALEX);
    expect(await blue.routes.place(MACHINE, next.id, ALEX)).toMatchObject({ here: false, entry: { url: 'http://otterflo-green-api-1:4302/' } });
  });

  it("asks the holding instance before refusing a new sign-in, and forgets one it no longer has", async () => {
    const { id } = await openOnBlue();
    fetchMock.mockResolvedValueOnce(Response.json({ ended: false, expiresAt: new Date().toISOString() }));
    expect(await green.routes.openOf(MACHINE, true)).toEqual({ id });
    expect(fetchMock.mock.calls[0]![0]).toBe(`http://otterflo-blue-api-1:4302/internal/machines/${MACHINE}/terminals/${id}`);
    // Slow isn't gone: the machine keeps its one terminal.
    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    expect(await green.routes.openOf(MACHINE, true)).toEqual({ id });
    // A blue started again at the same address knows nothing of it.
    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }));
    expect(await green.routes.openOf(MACHINE, true)).toBeNull();
    expect(redis.data.has(machineTerminalKey(MACHINE))).toBe(false);
  });

  it('types through the holding instance: 409 once it ended, and "start again" when it stopped', async () => {
    const { id, place } = await openOnBlue();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await green.routes.input(place, { data: 'code-from-claude-ai\r' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`http://otterflo-blue-api-1:4302/internal/machines/${MACHINE}/terminals/${id}/person/input`);
    expect(JSON.parse(init.body)).toEqual({ data: 'code-from-claude-ai\r' });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 409 }));
    await expect(green.routes.input(place, { data: 'late' })).rejects.toMatchObject({ status: 409, message: TERMINAL_ENDED });
    fetchMock.mockRejectedValueOnce(refused());
    await expect(green.routes.input(place, { data: 'later' })).rejects.toMatchObject({ status: 409, message: TERMINAL_RESTARTED });
    // Slow isn't gone: the entry stays.
    await blue.routes.open(OTHER_MACHINE, ALEX).then(async ({ id: other }) => {
      const slow = (await green.routes.place(OTHER_MACHINE, other, ALEX)) as ElsewhereTerminal;
      fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
      await expect(green.routes.input(slow, { data: 'x' })).rejects.toMatchObject({ status: 503 });
      expect(redis.data.get(machineTerminalKey(OTHER_MACHINE))).toBe(other);
    });
  });

  it("passes the runner's report on to the holding instance, with only what a terminal reads", async () => {
    const { id } = await openOnBlue();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await green.routes.reported(MACHINE, { state: 'ready', signIn: 'signed_in', account: { email: 'alex@acme.example' }, claudeCodeVersion: '2.1.330' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`http://otterflo-blue-api-1:4302/internal/machines/${MACHINE}/terminals/${id}/report`);
    expect(JSON.parse(init.body)).toEqual({ signIn: 'signed_in' });
    await green.routes.machineGone(MACHINE);
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ gone: true });
    // The instance holding it reads its own reports itself.
    fetchMock.mockClear();
    await blue.routes.reported(MACHINE, { signIn: 'signed_out' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('frees the machine for a new sign-in when its terminal ends, or its instance stops', async () => {
    const { id } = await openOnBlue();
    blue.terminals.closeByPerson(id);
    await vi.waitFor(() => expect(redis.data.has(machineTerminalKey(MACHINE))).toBe(false));
    expect(await green.routes.openOf(MACHINE)).toBeNull();

    const next = await blue.routes.open(MACHINE, ALEX);
    const events: TerminalEvent[] = [];
    blue.terminals.subscribe(next.id, (event) => events.push(event));
    blue.terminals.onModuleDestroy();
    expect(events).toEqual([{ type: 'ended', data: { reason: 'closed', signIn: 'signed_out', message: TERMINAL_RESTARTED } }]);
    await vi.waitFor(() => expect(redis.data.has(machineTerminalKey(MACHINE))).toBe(false));
  });
});
