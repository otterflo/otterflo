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

/**
 * Reads the person's stream of a terminal until it ends or `signal` aborts: each event to
 * `onEvent`. Resolves once the stream is done; a stream that broke ends as `closed`.
 */
export async function readTerminal(
  machineId: string,
  terminalId: string,
  onEvent: (event: TerminalEvent) => void,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  let ended = false;
  const emit = (event: TerminalEvent) => {
    if (ended) return;
    if (event.type === "ended") ended = true;
    onEvent(event);
  };
  try {
    const response = await fetchImpl(`${env.apiUrl}${terminalPath(machineId, terminalId)}`, { credentials: "include", headers: { Accept: "text/event-stream" }, signal });
    if (!response.ok || !response.body) {
      emit({ type: "ended", reason: "closed", signIn: "signed_out", message: response.status === 404 ? "This sign-in isn't open any more. Start a new one." : null });
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const message of parser.push(decoder.decode(value, { stream: true }))) {
        const event = terminalEventOf(message.event, message.data);
        if (event) emit(event);
      }
    }
  } catch {
    if (signal.aborted) return;
  }
  emit({ type: "ended", reason: "closed", signIn: "signed_out", message: null });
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
