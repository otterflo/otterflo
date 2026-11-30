/**
 * The sign-in terminal's wire, as the web app uses it (contracts/agent-runs.md, "Endpoints"):
 * `GET /v1/machines/:id/terminals/:tid`, server-sent `output` `{ data }` (base64 bytes) and then
 * `ended` `{ reason, signIn, message? }`; `POST …/input` `{ data }` or `{ cols, rows }`; `DELETE`
 * to close it. Nothing is kept: the screen exists only in the page while it is open.
 */
import { env } from "@/env";
import { SseParser } from "@/features/chats/sse";
import type { MachineSignIn, TerminalEndReason, TerminalEvent } from "./types";

const terminalPath = (machineId: string, terminalId: string) => `/v1/machines/${encodeURIComponent(machineId)}/terminals/${encodeURIComponent(terminalId)}`;

/** One server-sent message as a terminal event; null for anything else. */
export function terminalEventOf(event: string, data: string): TerminalEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const body = parsed as Record<string, unknown>;
  if (event === "output" && typeof body.data === "string") {
    const text = atob(body.data);
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index);
    return { type: "output", bytes };
  }
  if (event === "ended") {
    const reasons: TerminalEndReason[] = ["exited", "closed", "expired", "machine_gone"];
    const reason = reasons.includes(body.reason as TerminalEndReason) ? (body.reason as TerminalEndReason) : "exited";
    const signIn: MachineSignIn = body.signIn === "signed_in" ? "signed_in" : "signed_out";
    return { type: "ended", reason, signIn, message: typeof body.message === "string" ? body.message : null };
  }
  return null;
}

/** A stream that broke before its terminal ended connects again, at most this many times in a row. */
export const RECONNECTS = 5;
const RECONNECT_MS = 1_000;

/** What one connection to the stream came to. */
type Reading = "ended" | "gone" | "broken";

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * Reads the person's stream of a terminal until it ends or `signal` aborts: each event to
 * `onEvent`. A stream that breaks before the terminal ended (an API instance restarting in a
 * deploy, a proxy reloading) connects again, to whichever instance answers, and gets what comes
 * after (contracts/agent-runs.md, "Several API instances"). Resolves once the stream is done; one
 * that keeps breaking ends as `closed`.
 */
export async function readTerminal(
  machineId: string,
  terminalId: string,
  onEvent: (event: TerminalEvent) => void,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  reconnectMs = RECONNECT_MS,
): Promise<void> {
  let ended = false;
  const emit = (event: TerminalEvent) => {
    if (ended) return;
    if (event.type === "ended") ended = true;
    onEvent(event);
  };
  let broken = 0;
  while (!signal.aborted) {
    let delivered = false;
    const reading = await readOnce(
      machineId,
      terminalId,
      (event) => {
        delivered = true;
        emit(event);
      },
      signal,
      fetchImpl,
    );
    if (reading === "ended" || ended) return;
    if (reading === "gone") {
      emit({ type: "ended", reason: "closed", signIn: "signed_out", message: "This sign-in isn't open any more. Start a new one." });
      return;
    }
    broken = delivered ? 1 : broken + 1;
    if (signal.aborted || broken > RECONNECTS) break;
    await pause(reconnectMs, signal);
  }
  if (!signal.aborted) emit({ type: "ended", reason: "closed", signIn: "signed_out", message: null });
}

async function readOnce(machineId: string, terminalId: string, emit: (event: TerminalEvent) => void, signal: AbortSignal, fetchImpl: typeof fetch): Promise<Reading> {
  try {
    const response = await fetchImpl(`${env.apiUrl}${terminalPath(machineId, terminalId)}`, { credentials: "include", headers: { Accept: "text/event-stream" }, signal });
    if (response.status === 404) return "gone";
    if (!response.ok || !response.body) return "broken";
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return "broken";
      for (const message of parser.push(decoder.decode(value, { stream: true }))) {
        const event = terminalEventOf(message.event, message.data);
        if (!event) continue;
        emit(event);
        if (event.type === "ended") {
          void reader.cancel().catch(() => undefined);
          return "ended";
        }
      }
    }
  } catch {
    return "broken";
  }
}

/** Keystrokes as UTF-8 text, at most 4 KiB a request: longer pastes go in pieces. */
export function inputPieces(text: string, max = 4096): string[] {
  const pieces: string[] = [];
  let piece = "";
  for (const char of text) {
    const size = new TextEncoder().encode(piece + char).length;
    if (size > max && piece) {
      pieces.push(piece);
      piece = char;
    } else {
      piece += char;
    }
  }
  if (piece) pieces.push(piece);
  return pieces;
}

async function send(machineId: string, terminalId: string, method: "POST" | "DELETE", body?: unknown, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const path = terminalPath(machineId, terminalId) + (method === "POST" ? "/input" : "");
  try {
    const response = await fetchImpl(`${env.apiUrl}${path}`, {
      method,
      credentials: "include",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** The person's keystrokes, in order. False once the terminal ended (409) or can't be reached. */
export async function typeInto(machineId: string, terminalId: string, text: string, fetchImpl?: typeof fetch): Promise<boolean> {
  for (const piece of inputPieces(text)) if (!(await send(machineId, terminalId, "POST", { data: piece }, fetchImpl))) return false;
  return true;
}

export function resizeTerminal(machineId: string, terminalId: string, cols: number, rows: number, fetchImpl?: typeof fetch): Promise<boolean> {
  return send(machineId, terminalId, "POST", { cols, rows }, fetchImpl);
}

/** The sign-in stops, as Ctrl-C would. */
export function closeTerminal(machineId: string, terminalId: string, fetchImpl?: typeof fetch): Promise<boolean> {
  return send(machineId, terminalId, "DELETE", undefined, fetchImpl);
}

/** Whether the screen so far shows Claude Code waiting for the code from claude.ai. */
export function wantsCode(screen: string): boolean {
  return /paste code here/i.test(screen);
}
