import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { AppError, conflict, notFound, unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { type MachineReport, type MachineSignIn, TERMINAL_ENDED, TERMINAL_OPEN, TERMINAL_RESTARTED } from '../lib/machine-types.js';
import {
  CLAIM_SCRIPT,
  ENDED_ENTRY_MS,
  entryOf,
  LineReader,
  machineTerminalKey,
  PERSON_HEADER,
  RELEASE_SCRIPT,
  type TerminalEntry,
  terminalEntryKey,
  terminalEventOfLine,
  unreachable,
} from '../lib/terminal-routes.js';
import { MachineTerminalsService, type TerminalEvent } from './machine-terminals.service.js';

/** How long a call to the instance holding a terminal may take (its stream excepted, once it answered). */
const CALL_MS = 5_000;
const UNREACHABLE_MACHINE = "Your cloud machine can't be reached right now. Try again in a moment.";

/** Where a person's terminal is: in this instance's memory, or in the one its entry names. */
export type TerminalPlace = HereTerminal | ElsewhereTerminal;
export interface HereTerminal {
  here: true;
  id: string;
  machineId: string;
  userId: string;
  ended: boolean;
}
export interface ElsewhereTerminal {
  here: false;
  id: string;
  machineId: string;
  userId: string;
  entry: TerminalEntry;
}

type Listener = (event: TerminalEvent) => void;
/** A person's stream: each event to `listener`; `close` ends it with no `ended` event (the web app connects again). */
export type TerminalSubscription = (listener: Listener, close: () => void) => () => void;

/** The holding instance answered oddly or slowly: the person's stream closes, and the web app connects again. */
const closedAtOnce: TerminalSubscription = (_listener, close) => {
  close();
  return () => undefined;
};

/**
 * Sign-in terminals with several API instances (contracts/agent-runs.md, "Several API
 * instances"): no sticky routing. A terminal lives in the memory of the instance that opened it
 * (the runner connects to that one, at its `API_INSTANCE_URL`); Redis keeps which instance that is,
 * by terminal and by machine, with ids and its address only. Whichever instance a person's request
 * reaches answers it: from its own memory, or by passing it on, once, to the holding instance's
 * `/internal/machines/…/person` routes. The terminal's bytes go instance to instance, never through
 * Redis. When the holding instance stops, its terminals end with "Start again"; when it can't be
 * reached at all, the instance passing the request on says the same and forgets the entry.
 */
@Injectable()
export class MachineTerminalRoutesService {
  private readonly logger = new Logger(MachineTerminalRoutesService.name);
  /** This instance in the directory: new each start, so no instance answers for one that stopped. */
  readonly instanceId = randomUUID();

  constructor(
    private readonly redis: RedisService,
    private readonly terminals: MachineTerminalsService,
    @InjectEnv() private readonly env: Env,
  ) {
    this.terminals.setEndedListener((terminal) => void this.released(terminal.machineId, terminal.id));
  }

  /** Where the runner and the other API instances reach this one. */
  get address(): string {
    return this.env.API_INSTANCE_URL ?? this.env.API_INTERNAL_URL ?? this.env.API_PUBLIC_URL;
  }

  /**
   * A new terminal for the machine's person, in this instance's memory, unless the machine has one
   * open on any instance: then `409 terminal_open` with that one's id.
   */
  async open(machineId: string, userId: string): Promise<{ id: string; expiresAt: Date }> {
    const terminal = this.terminals.open(machineId, userId);
    const ttl = Math.max(1, terminal.expiresAt.getTime() - Date.now());
    const entry: TerminalEntry = { instance: this.instanceId, url: this.address, machineId, userId };
    const claim = () =>
      this.redis.client.eval(CLAIM_SCRIPT, 2, machineTerminalKey(machineId), terminalEntryKey(terminal.id), terminal.id, JSON.stringify(entry), ttl, ttl + ENDED_ENTRY_MS);
    let claimed: string;
    try {
      claimed = String(await claim());
      // The other instance's terminal ended between the two steps: take the machine's place now.
      if (claimed === '-') claimed = String(await claim());
    } catch {
      this.terminals.discard(terminal.id);
      throw unavailable(UNREACHABLE_MACHINE);
    }
    if (claimed !== 'OK') {
      this.terminals.discard(terminal.id);
      throw new AppError('terminal_open', TERMINAL_OPEN, 409, claimed === '-' ? undefined : { terminalId: claimed });
    }
    return terminal;
  }

  /**
   * The machine's open terminal, on whichever instance. `check`: asks the instance holding it, and
   * forgets the entry when that instance no longer has it open (it stopped), so a new sign-in starts.
   */
  async openOf(machineId: string, check = false): Promise<{ id: string } | null> {
    const local = this.terminals.openOf(machineId);
    if (local) return { id: local.id };
    const id = await this.redis.client.get(machineTerminalKey(machineId)).catch(() => null);
    if (!id) return null;
    if (!check) return { id };
    const entry = await this.entry(id);
    if (entry && entry.instance !== this.instanceId && (await this.holds(entry, id))) return { id };
    await this.forget(machineId, id);
    return null;
  }

  /** Where the person's terminal on their machine is; null when no instance has it for them (a 404). */
  async place(machineId: string, terminalId: string, userId: string): Promise<TerminalPlace | null> {
    const local = this.terminals.find(machineId, terminalId, userId);
    if (local) return { here: true, id: local.id, machineId, userId, ended: local.ended };
    const entry = await this.entry(terminalId);
    if (!entry || entry.instance === this.instanceId || entry.machineId !== machineId || entry.userId !== userId) return null;
    return { here: false, id: terminalId, machineId, userId, entry };
  }

  /**
   * The person's stream of a terminal another instance holds, through that instance: `404` when it
   * doesn't have it. An instance that can't be reached ends it with "Start again"; a stream between
   * the two that breaks closes the person's, and the web app connects again.
   */
  async stream(place: ElsewhereTerminal): Promise<TerminalSubscription> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CALL_MS);
    let res: Response;
    try {
      res = await fetch(this.url(place.entry, `${place.machineId}/terminals/${place.id}/person`), { headers: this.headers(place.userId), signal: controller.signal });
    } catch (error) {
      if (!unreachable(error)) return closedAtOnce;
      await this.forget(place.machineId, place.id);
      return this.restarted(place.machineId);
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      throw notFound('Sign-in not found.');
    }
    const body = res.ok ? res.body : null;
    if (!body) {
      await res.body?.cancel().catch(() => undefined);
      return closedAtOnce;
    }
    return (listener, close) => {
      void this.relay(body, listener, close, controller.signal);
      return () => controller.abort();
    };
  }

  /** The person's keystrokes or size, through the instance holding the terminal. */
  async input(place: ElsewhereTerminal, input: { data?: string; cols?: number; rows?: number }): Promise<void> {
    let res: Response;
    try {
      res = await this.call(place.entry, `${place.machineId}/terminals/${place.id}/person/input`, {
        method: 'POST',
        headers: { ...this.headers(place.userId), 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
    } catch (error) {
      if (!unreachable(error)) throw unavailable(UNREACHABLE_MACHINE);
      await this.forget(place.machineId, place.id);
      throw conflict(TERMINAL_RESTARTED);
    }
    await res.body?.cancel().catch(() => undefined);
    if (res.status === 204) return;
    if (res.status === 404) throw notFound('Sign-in not found.');
    if (res.status === 409) throw conflict(TERMINAL_ENDED);
    throw unavailable(UNREACHABLE_MACHINE);
  }

  /** The person closes a terminal another instance holds. */
  async close(place: ElsewhereTerminal): Promise<void> {
    try {
      const res = await this.call(place.entry, `${place.machineId}/terminals/${place.id}/person/close`, { method: 'POST', headers: this.headers(place.userId) });
      await res.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (unreachable(error)) await this.forget(place.machineId, place.id);
    }
  }

  /** What the runner reported of a machine (to whichever instance), for its terminal wherever it is. */
  async reported(machineId: string, report: MachineReport): Promise<void> {
    await this.terminals.reported(machineId, report);
    // What a terminal reads of a report, and nothing else of the machine's.
    const { signIn, terminal, error } = report;
    if (signIn || terminal) await this.toHolder(machineId, { signIn, terminal, error });
  }

  /** The machine went: its terminal ends, wherever it is. */
  async machineGone(machineId: string): Promise<void> {
    this.terminals.machineGone(machineId);
    await this.toHolder(machineId, { gone: true });
  }

  /** Passes the runner's report on to the instance holding the machine's open terminal, if that isn't this one. */
  private async toHolder(machineId: string, body: Pick<MachineReport, 'signIn' | 'terminal' | 'error'> | { gone: true }): Promise<void> {
    const id = await this.redis.client.get(machineTerminalKey(machineId)).catch(() => null);
    if (!id || this.terminals.find(machineId, id)) return;
    const entry = await this.entry(id);
    if (!entry || entry.instance === this.instanceId) return;
    try {
      const res = await this.call(entry, `${machineId}/terminals/${id}/report`, {
        method: 'POST',
        headers: { ...this.headers(entry.userId), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      await res.body?.cancel().catch(() => undefined);
    } catch (error) {
      // The holding instance ends the terminal on its own when the runner's streams end.
      if (unreachable(error)) await this.forget(machineId, id);
      else this.logger.warn(`Machine ${machineId}: could not pass the runner's report to the instance holding its sign-in: ${String(error)}`);
    }
  }

  /** Reads the holding instance's lines into the person's stream until the terminal ends. */
  private async relay(body: ReadableStream<Uint8Array>, listener: Listener, close: () => void, signal: AbortSignal): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const lines = new LineReader();
    let ended = false;
    try {
      while (!ended) {
        const { value, done } = await reader.read();
        if (done) break;
        lines.push(decoder.decode(value, { stream: true }), (line) => {
          const event = ended ? null : terminalEventOfLine(line);
          if (!event) return;
          if (event.type === 'ended') ended = true;
          listener(event);
        });
      }
    } catch {
      // The stream between the two instances broke.
    }
    await reader.cancel().catch(() => undefined);
    // It broke before the terminal ended: the person's stream closes, and the web app connects again.
    if (!ended && !signal.aborted) close();
  }

  /** A stream that ends at once: the instance holding the terminal stopped. */
  private restarted(machineId: string): TerminalSubscription {
    return (listener) => {
      let open = true;
      void this.terminals.signInOfMachine(machineId).then((signIn) => {
        const after: MachineSignIn = signIn === 'signed_in' ? 'signed_in' : 'signed_out';
        if (open) listener({ type: 'ended', data: { reason: 'closed', signIn: after, message: TERMINAL_RESTARTED } });
      });
      return () => {
        open = false;
      };
    };
  }

  /**
   * Whether the instance an entry names still holds the terminal, open. Only an answer that it
   * doesn't (`404`, or ended), or nothing listening at its address, counts as no: a slow or odd
   * answer keeps the terminal, so a machine never gets two.
   */
  private async holds(entry: TerminalEntry, terminalId: string): Promise<boolean> {
    try {
      const res = await this.call(entry, `${entry.machineId}/terminals/${terminalId}`, { method: 'GET', headers: this.headers(entry.userId) });
      if (res.ok) return ((await res.json()) as { ended?: unknown }).ended === false;
      await res.body?.cancel().catch(() => undefined);
      return res.status !== 404;
    } catch (error) {
      return !unreachable(error);
    }
  }

  private async entry(terminalId: string): Promise<TerminalEntry | null> {
    return entryOf(await this.redis.client.get(terminalEntryKey(terminalId)).catch(() => null));
  }

  /** A terminal of this instance ended: the machine may open another, and its entry stays a minute. */
  private async released(machineId: string, terminalId: string): Promise<void> {
    try {
      await this.redis.client.eval(RELEASE_SCRIPT, 1, machineTerminalKey(machineId), terminalId);
      await this.redis.client.pexpire(terminalEntryKey(terminalId), ENDED_ENTRY_MS);
    } catch (error) {
      this.logger.warn(`Machine ${machineId}: could not release its ended sign-in: ${String(error)}`);
    }
  }

  /** The instance holding a terminal is gone: its entry goes, and the machine may open another. */
  private async forget(machineId: string, terminalId: string): Promise<void> {
    await this.redis.client.eval(RELEASE_SCRIPT, 1, machineTerminalKey(machineId), terminalId).catch(() => undefined);
    await this.redis.client.del(terminalEntryKey(terminalId)).catch(() => undefined);
  }

  private call(entry: TerminalEntry, path: string, init: RequestInit): Promise<Response> {
    return fetch(this.url(entry, path), { ...init, signal: AbortSignal.timeout(CALL_MS) });
  }

  private url(entry: TerminalEntry, path: string): string {
    return `${entry.url.replace(/\/+$/, '')}/internal/machines/${path}`;
  }

  private headers(userId: string): Record<string, string> {
    return { authorization: `Bearer ${this.env.AGENTS_SERVICE_TOKEN ?? ''}`, [PERSON_HEADER]: userId };
  }
}
