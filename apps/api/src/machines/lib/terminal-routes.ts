// Which API instance holds a sign-in terminal (contracts/agent-runs.md, "Several API instances").
// A terminal lives in the memory of the instance that opened it; Redis says which one, with ids and
// that instance's address only, never a terminal's bytes. Framework-free.
import type { TerminalEndReason, TerminalEvent } from '../services/machine-terminals.service.js';
import type { MachineSignIn } from './machine-types.js';

/** A terminal's entry: the instance holding it, where the other instances reach it, and whose it is. */
export interface TerminalEntry {
  /** The holding instance's id, new each time an instance starts. */
  instance: string;
  /** Its `API_INSTANCE_URL`. */
  url: string;
  machineId: string;
  userId: string;
}

/** The terminal's entry, kept a minute past the terminal's end so late requests hear that it ended. */
export const terminalEntryKey = (terminalId: string): string => `otterflo:machine-terminals:${terminalId}`;
/** The machine's open terminal, on whichever instance: at most one. */
export const machineTerminalKey = (machineId: string): string => `otterflo:machine-terminals:machine:${machineId}`;

/** How long an ended terminal's entry stays, as its instance keeps the terminal itself. */
export const ENDED_ENTRY_MS = 60_000;

/** The person who asked, on a request one instance passes to the one holding the terminal. */
export const PERSON_HEADER = 'x-otterflo-person';

/**
 * Takes the machine's one open terminal for this one, and writes its entry: `OK`, or the id of the
 * terminal another instance opened first (`-` if that one ended just now).
 * KEYS: the machine's key, the entry's key. ARGV: terminal id, entry, the machine key's and the entry's time to live (ms).
 */
export const CLAIM_SCRIPT = `
if redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[3], 'NX') then
  redis.call('SET', KEYS[2], ARGV[2], 'PX', ARGV[4])
  return 'OK'
end
return redis.call('GET', KEYS[1]) or '-'`;

/** Deletes the machine's key only while it still names this terminal. KEYS: the machine's key. ARGV: terminal id. */
export const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

export function entryOf(raw: string | null): TerminalEntry | null {
  if (!raw) return null;
  try {
    const entry = JSON.parse(raw) as Partial<TerminalEntry>;
    const fields = [entry.instance, entry.url, entry.machineId, entry.userId];
    return fields.every((field) => typeof field === 'string' && field) ? (entry as TerminalEntry) : null;
  } catch {
    return null;
  }
}

const REASONS: readonly TerminalEndReason[] = ['exited', 'closed', 'expired', 'machine_gone'];

/** One line of the holding instance's stream as a terminal event; null for a heartbeat or anything else. */
export function terminalEventOfLine(line: string): TerminalEvent | null {
  if (!line.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  const event = parsed as { type?: unknown; data?: Record<string, unknown> } | null;
  if (!event || typeof event.data !== 'object' || !event.data) return null;
  if (event.type === 'output' && typeof event.data.data === 'string') return { type: 'output', data: { data: event.data.data } };
  if (event.type === 'ended') {
    const reason = REASONS.includes(event.data.reason as TerminalEndReason) ? (event.data.reason as TerminalEndReason) : 'exited';
    const signIn: MachineSignIn = event.data.signIn === 'signed_in' ? 'signed_in' : 'signed_out';
    const message = typeof event.data.message === 'string' ? event.data.message : undefined;
    return { type: 'ended', data: { reason, signIn, ...(message ? { message } : {}) } };
  }
  return null;
}

/** Connection errors that mean nothing listens at an instance's address any more (it stopped). */
const GONE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH']);

/** Whether a failed call means the instance it went to is gone (not merely slow). */
export function unreachable(error: unknown): boolean {
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === 'string' && GONE_CODES.has(code);
}

/** Splits a stream of text into lines as it comes: each finished line to `onLine`. */
export class LineReader {
  private buffer = '';

  push(text: string, onLine: (line: string) => void): void {
    this.buffer += text;
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      onLine(this.buffer.slice(0, newline));
      this.buffer = this.buffer.slice(newline + 1);
      newline = this.buffer.indexOf('\n');
    }
  }
}
