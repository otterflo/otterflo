import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TERMINAL_MS, TERMINAL_PROBE_MS, TERMINAL_START_MS } from '../../lib/machine-types.js';
import { MachineTerminalsService, type TerminalEvent } from '../machine-terminals.service.js';

const MACHINE = '6f1c3d20-0000-4000-8000-0000000000aa';
const ALEX = '6f1c3d20-0000-4000-8000-000000000001';

function sink() {
  const lines: string[] = [];
  let ended = false;
  return { lines, ended: () => ended, write: (line: string) => lines.push(line), end: () => (ended = true) };
}

const decoded = (events: TerminalEvent[]) =>
  events
    .filter((e) => e.type === 'output')
    .map((e) => Buffer.from((e.data as { data: string }).data, 'base64').toString())
    .join('');

describe('the sign-in terminal relay', () => {
  let relay: MachineTerminalsService;
  let signIn: 'signed_out' | 'signed_in';

  beforeEach(() => {
    vi.useFakeTimers();
    relay = new MachineTerminalsService();
    signIn = 'signed_out';
    relay.setSignInReader(async () => signIn);
  });
  afterEach(() => {
    relay.onModuleDestroy();
    vi.useRealTimers();
  });

  it("joins the runner's output to the person's stream and their keystrokes to the runner's", async () => {
    const terminal = relay.open(MACHINE, ALEX);
    expect(relay.openOf(MACHINE)?.id).toBe(terminal.id);
    const body = new PassThrough();
    const reading = relay.output(terminal.id, body);
    // The prompt came before the person's stream: their first stream gets it.
    body.write('Paste code here if prompted > ');
    await vi.advanceTimersByTimeAsync(0);
    const events: TerminalEvent[] = [];
    relay.subscribe(terminal.id, (event) => events.push(event));
    expect(decoded(events)).toBe('Paste code here if prompted > ');

    // Keystrokes before the runner's input stream wait for it, then go as they come.
    expect(relay.input(terminal.id, { data: 'abc#123' })).toBe(true);
    const runner = sink();
    relay.connectInput(terminal.id, runner);
    expect(relay.input(terminal.id, { data: '\r', cols: 120, rows: 40 })).toBe(true);
    expect(runner.lines.map((l) => JSON.parse(l))).toEqual([
      { data: Buffer.from('abc#123').toString('base64') },
      { data: Buffer.from('\r').toString('base64') },
      { cols: 120, rows: 40 },
    ]);

    body.write('Login successful.');
    body.end();
    await reading;
    // The command exited; the runner's probe says how the sign-in reads now.
    signIn = 'signed_in';
    await relay.reported(MACHINE, { signIn: 'signed_in' });
    expect(decoded(events)).toBe('Paste code here if prompted > Login successful.');
    expect(events.at(-1)).toEqual({ type: 'ended', data: { reason: 'exited', signIn: 'signed_in' } });
    expect(runner.ended()).toBe(true);
    expect(relay.input(terminal.id, { data: 'x' })).toBe(false);
    expect(relay.openOf(MACHINE)).toBeNull();
  });

  it('closes when the person closes it, and tells the runner', async () => {
    const terminal = relay.open(MACHINE, ALEX);
    const runner = sink();
    relay.connectInput(terminal.id, runner);
    const body = new PassThrough();
    const reading = relay.output(terminal.id, body);
    const events: TerminalEvent[] = [];
    relay.subscribe(terminal.id, (event) => events.push(event));
    relay.closeByPerson(terminal.id);
    expect(runner.lines.map((l) => JSON.parse(l))).toEqual([{ close: true }]);
    expect(runner.ended()).toBe(true);
    body.end();
    await reading;
    await relay.reported(MACHINE, { signIn: 'signed_out' });
    expect(events.at(-1)).toEqual({ type: 'ended', data: { reason: 'closed', signIn: 'signed_out' } });
  });

  it('expires after 10 minutes, and ends when the runner never opens it or the machine goes', async () => {
    const expiring = relay.open(MACHINE, ALEX);
    const body = new PassThrough();
    void relay.output(expiring.id, body);
    const events: TerminalEvent[] = [];
    relay.subscribe(expiring.id, (event) => events.push(event));
    await vi.advanceTimersByTimeAsync(TERMINAL_MS + TERMINAL_PROBE_MS);
    expect(events.at(-1)).toEqual({ type: 'ended', data: { reason: 'expired', signIn: 'signed_out' } });

    const unanswered = relay.open(MACHINE, ALEX);
    const heard: TerminalEvent[] = [];
    relay.subscribe(unanswered.id, (event) => heard.push(event));
    await vi.advanceTimersByTimeAsync(TERMINAL_START_MS);
    expect(heard.at(-1)).toMatchObject({ type: 'ended', data: { reason: 'exited', message: expect.stringContaining("didn't start") } });

    const lost = relay.open(MACHINE, ALEX);
    const told: TerminalEvent[] = [];
    relay.subscribe(lost.id, (event) => told.push(event));
    relay.machineGone(MACHINE);
    expect(told.at(-1)).toEqual({ type: 'ended', data: { reason: 'machine_gone', signIn: 'signed_out' } });
  });

  it("ends a terminal that didn't open with the runner's words", async () => {
    const terminal = relay.open(MACHINE, ALEX);
    const events: TerminalEvent[] = [];
    relay.subscribe(terminal.id, (event) => events.push(event));
    await relay.reported(MACHINE, { terminal: terminal.id, error: 'Your cloud machine was lost. Set it up again and sign in to Claude.' });
    expect(events.at(-1)).toEqual({
      type: 'ended',
      data: { reason: 'exited', signIn: 'signed_out', message: 'Your cloud machine was lost. Set it up again and sign in to Claude.' },
    });
  });

  it("finds a terminal only on its machine, and for its person", () => {
    const terminal = relay.open(MACHINE, ALEX);
    expect(relay.find(MACHINE, terminal.id, ALEX)).toMatchObject({ id: terminal.id, ended: false });
    expect(relay.find(MACHINE, terminal.id, '6f1c3d20-0000-4000-8000-000000000002')).toBeNull();
    expect(relay.find('6f1c3d20-0000-4000-8000-0000000000bb', terminal.id)).toBeNull();
  });
});
