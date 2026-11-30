import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { Readable } from 'node:stream';
import {
  EARLY_OUTPUT_BYTES,
  inputLines,
  type MachineSignIn,
  TERMINAL_DIDNT_START,
  TERMINAL_MS,
  TERMINAL_PROBE_MS,
  TERMINAL_RESTARTED,
  TERMINAL_START_MS,
} from '../lib/machine-types.js';

export type TerminalEndReason = 'exited' | 'closed' | 'expired' | 'machine_gone';

/** What a person's stream gets: the terminal's bytes, then how it ended. */
export type TerminalEvent =
  | { type: 'output'; data: { data: string } }
  | { type: 'ended'; data: { reason: TerminalEndReason; signIn: MachineSignIn; message?: string } };

/** Where the runner reads the person's keystrokes: lines of JSON, as they come. */
export interface InputSink {
  write(line: string): void;
  end(): void;
}

interface Terminal {
  id: string;
  machineId: string;
  userId: string;
  expiresAt: Date;
  listeners: Set<(event: TerminalEvent) => void>;
  /** Output before the person's stream connected, in memory only, at most EARLY_OUTPUT_BYTES. */
  early: Buffer[];
  earlyBytes: number;
  /** Lines for the runner that came before it connected. */
  pending: string[];
  sink: InputSink | null;
  runnerConnected: boolean;
  outputEnded: boolean;
  /** Why it is ending, once the person closed it or its time ran out. */
  ending: TerminalEndReason | null;
  ended: { reason: TerminalEndReason; signIn: MachineSignIn; message?: string } | null;
  timers: NodeJS.Timeout[];
}

/**
 * The machines' sign-in terminals this API instance holds (contracts/agent-runs.md, "Signing in"):
 * the person's stream and the runner's two streams, joined in memory. Nothing of a terminal's bytes
 * is logged, stored or sent anywhere else, and nothing is kept for a reconnect: a person's stream
 * gets only what comes after it connects, except the prompt that came before their first one did.
 */
@Injectable()
export class MachineTerminalsService implements OnModuleDestroy {
  private readonly terminals = new Map<string, Terminal>();
  /** How a machine's sign-in reads now, for the `ended` event. */
  private signInOf: (machineId: string) => Promise<MachineSignIn> = async () => 'signed_out';
  /** Told when a terminal ends, so the other instances stop sending its requests here. */
  private endedListener: (terminal: { id: string; machineId: string }) => void = () => undefined;

  /** The machines service tells the relay how to read a machine's sign-in. */
  setSignInReader(reader: (machineId: string) => Promise<MachineSignIn>): void {
    this.signInOf = reader;
  }

  /** The terminal routes hear when each terminal ends. */
  setEndedListener(listener: (terminal: { id: string; machineId: string }) => void): void {
    this.endedListener = listener;
  }

  /** How the machine's sign-in reads now. */
  signInOfMachine(machineId: string): Promise<MachineSignIn> {
    return this.signInOf(machineId).catch((): MachineSignIn => 'signed_out');
  }

  /** This instance stops (a deploy, a restart): its terminals end, saying to start again. */
  onModuleDestroy(): void {
    for (const terminal of [...this.terminals.values()]) this.finish(terminal, 'closed', 'signed_out', TERMINAL_RESTARTED);
  }

  /** The open terminal of a machine on this instance, if any. */
  openOf(machineId: string): { id: string; expiresAt: Date } | null {
    for (const terminal of this.terminals.values()) {
      if (terminal.machineId === machineId && !terminal.ended) return { id: terminal.id, expiresAt: terminal.expiresAt };
    }
    return null;
  }

  /** A new terminal for the machine's person, open for 10 minutes. */
  open(machineId: string, userId: string, now = Date.now()): { id: string; expiresAt: Date } {
    const terminal: Terminal = {
      id: randomUUID(),
      machineId,
      userId,
      expiresAt: new Date(now + TERMINAL_MS),
      listeners: new Set(),
      early: [],
      earlyBytes: 0,
      pending: [],
      sink: null,
      runnerConnected: false,
      outputEnded: false,
      ending: null,
      ended: null,
      timers: [],
    };
    this.terminals.set(terminal.id, terminal);
    this.later(terminal, TERMINAL_MS, () => this.close(terminal, 'expired'));
    this.later(terminal, TERMINAL_START_MS, () => {
      if (!terminal.runnerConnected) void this.end(terminal, 'exited', TERMINAL_DIDNT_START);
    });
    return { id: terminal.id, expiresAt: terminal.expiresAt };
  }

  /** Drops a terminal no one has seen yet (another instance opened the machine's first), with no event. */
  discard(terminalId: string): void {
    const terminal = this.terminals.get(terminalId);
    if (!terminal) return;
    for (const timer of terminal.timers) clearTimeout(timer);
    this.terminals.delete(terminalId);
  }

  /** The terminal, if it is this person's on this machine; null otherwise (a 404 for them). */
  find(machineId: string, terminalId: string, userId?: string): { id: string; ended: boolean; expiresAt: Date } | null {
    const terminal = this.terminals.get(terminalId);
    if (!terminal || terminal.machineId !== machineId || (userId !== undefined && terminal.userId !== userId)) return null;
    return { id: terminal.id, ended: !!terminal.ended, expiresAt: terminal.expiresAt };
  }

  /**
   * The person's stream: `listener` gets each event; the first stream gets the prompt that came
   * before it. Returns how to stop listening; an ended terminal gets `ended` at once.
   */
  subscribe(terminalId: string, listener: (event: TerminalEvent) => void): () => void {
    const terminal = this.terminals.get(terminalId);
    if (!terminal) return () => undefined;
    if (terminal.ended) {
      listener({ type: 'ended', data: terminal.ended });
      return () => undefined;
    }
    for (const chunk of terminal.early) listener({ type: 'output', data: { data: chunk.toString('base64') } });
    terminal.early = [];
    terminal.earlyBytes = 0;
    terminal.listeners.add(listener);
    return () => terminal.listeners.delete(listener);
  }

  /** The person's keystrokes or size, for the runner. False once it ended. */
  input(terminalId: string, input: { data?: string; cols?: number; rows?: number }): boolean {
    const terminal = this.terminals.get(terminalId);
    if (!terminal || terminal.ended || terminal.ending) return false;
    for (const line of inputLines(input)) this.toRunner(terminal, line);
    return true;
  }

  /** The person closes it: Claude Code's sign-in stops, as Ctrl-C would. */
  closeByPerson(terminalId: string): void {
    const terminal = this.terminals.get(terminalId);
    if (terminal && !terminal.ended) this.close(terminal, 'closed');
  }

  /** The machine went: its terminal ends with it. */
  machineGone(machineId: string): void {
    for (const terminal of this.terminals.values()) {
      if (terminal.machineId === machineId && !terminal.ended) {
        this.toRunner(terminal, JSON.stringify({ close: true }));
        this.finish(terminal, 'machine_gone', 'signed_out');
      }
    }
  }

  /** The runner says what became of the machine: a terminal whose command exited ends with it. */
  async reported(machineId: string, report: { signIn?: string; terminal?: string; error?: string }): Promise<void> {
    for (const terminal of [...this.terminals.values()]) {
      if (terminal.machineId !== machineId || terminal.ended) continue;
      if (report.terminal === terminal.id && report.error) {
        await this.end(terminal, 'exited', report.error.slice(0, 300));
      } else if (terminal.outputEnded && (report.signIn === 'signed_in' || report.signIn === 'signed_out')) {
        this.finish(terminal, terminal.ending ?? 'exited', report.signIn);
      }
    }
  }

  /** The runner's stream of the terminal's bytes (`POST /internal/…/output`), until it ends. */
  async output(terminalId: string, body: Readable): Promise<void> {
    const terminal = this.terminals.get(terminalId);
    if (!terminal) return;
    terminal.runnerConnected = true;
    try {
      for await (const chunk of body) {
        if (terminal.ended) break;
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        if (!bytes.length) continue;
        if (terminal.listeners.size) {
          const event: TerminalEvent = { type: 'output', data: { data: bytes.toString('base64') } };
          for (const listener of terminal.listeners) listener(event);
        } else if (terminal.earlyBytes + bytes.length <= EARLY_OUTPUT_BYTES) {
          terminal.early.push(bytes);
          terminal.earlyBytes += bytes.length;
        }
      }
    } catch {
      // The runner's connection broke: the terminal ends as if its command exited.
    }
    terminal.outputEnded = true;
    if (terminal.ended) return;
    // The runner reads the account once the command exits; wait a little for it.
    this.later(terminal, TERMINAL_PROBE_MS, () => void this.end(terminal, terminal.ending ?? 'exited'));
  }

  /** The runner's stream of the person's keystrokes (`GET /internal/…/input`). */
  connectInput(terminalId: string, sink: InputSink): void {
    const terminal = this.terminals.get(terminalId);
    if (!terminal) {
      sink.end();
      return;
    }
    terminal.runnerConnected = true;
    terminal.sink?.end();
    terminal.sink = sink;
    for (const line of terminal.pending.splice(0)) sink.write(`${line}\n`);
    if (terminal.ended || terminal.ending) {
      sink.write(`${JSON.stringify({ close: true })}\n`);
      sink.end();
    }
  }

  /** The runner's input stream closed. */
  disconnectInput(terminalId: string, sink: InputSink): void {
    const terminal = this.terminals.get(terminalId);
    if (terminal?.sink === sink) terminal.sink = null;
  }

  private toRunner(terminal: Terminal, line: string): void {
    if (terminal.sink) terminal.sink.write(`${line}\n`);
    else if (terminal.pending.length < 1000) terminal.pending.push(line);
  }

  private close(terminal: Terminal, reason: TerminalEndReason): void {
    if (terminal.ended || terminal.ending) return;
    terminal.ending = reason;
    this.toRunner(terminal, JSON.stringify({ close: true }));
    terminal.sink?.end();
    terminal.sink = null;
    if (!terminal.runnerConnected || terminal.outputEnded) void this.end(terminal, reason);
    // The runner ends the command and its output; if it doesn't, the terminal ends anyway.
    else this.later(terminal, TERMINAL_PROBE_MS, () => void this.end(terminal, reason));
  }

  private async end(terminal: Terminal, reason: TerminalEndReason, message?: string): Promise<void> {
    if (terminal.ended) return;
    const signIn = await this.signInOf(terminal.machineId).catch((): MachineSignIn => 'signed_out');
    this.finish(terminal, reason, signIn, message);
  }

  private finish(terminal: Terminal, reason: TerminalEndReason, signIn: MachineSignIn, message?: string): void {
    if (terminal.ended) return;
    terminal.ended = { reason, signIn: signIn === 'signing_in' ? 'signed_out' : signIn, ...(message ? { message } : {}) };
    for (const timer of terminal.timers) clearTimeout(timer);
    terminal.timers = [];
    const event: TerminalEvent = { type: 'ended', data: terminal.ended };
    for (const listener of terminal.listeners) listener(event);
    terminal.listeners.clear();
    terminal.early = [];
    terminal.pending = [];
    if (terminal.sink) {
      terminal.sink.write(`${JSON.stringify({ close: true })}\n`);
      terminal.sink.end();
      terminal.sink = null;
    }
    this.endedListener({ id: terminal.id, machineId: terminal.machineId });
    // Kept a minute, ids only, so a late stream or keystroke hears that it ended.
    const forget = setTimeout(() => this.terminals.delete(terminal.id), 60_000);
    forget.unref?.();
  }

  private later(terminal: Terminal, ms: number, run: () => void): void {
    const timer = setTimeout(run, ms);
    timer.unref?.();
    terminal.timers.push(timer);
  }
}
