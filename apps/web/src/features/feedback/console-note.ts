/**
 * The app's recent errors, for a bug report's console note (contracts/product-api.md, "Feedback (hosted)"): uncaught
 * errors, rejected promises nobody caught and `console.error`, the last 20, kept in this tab only. Nothing leaves it
 * unless the person ticks "Include recent errors" and sends the form, which shows the note first.
 */

/** The most the API takes. */
export const NOTE_MAX_CHARS = 8000;
const MAX_ENTRIES = 20;
const ENTRY_MAX_CHARS = 1200;
const STACK_LINES = 6;

/** A URL's query string, which can carry tokens and codes, and bearer tokens, never go in a note. */
export function scrubbed(text: string): string {
  return text
    .replace(/(https?:\/\/[^\s?#"'`]+)\?[^\s#"'`]*/g, "$1?…")
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1…")
    .replace(/\bof[a-z]{1,3}_[A-Za-z0-9_]{12,}/g, "…");
}

/** One line for an error, a rejection's reason or `console.error`'s arguments, with the top of its stack. */
export function describe(value: unknown): string {
  if (value instanceof Error) {
    const stack = (value.stack ?? "").split("\n").slice(1, STACK_LINES + 1).map((line) => line.trim()).filter(Boolean);
    return [`${value.name}: ${value.message}`, ...stack.map((line) => `    ${line}`)].join("\n");
  }
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

export class RecentErrors {
  private entries: Array<{ at: number; text: string }> = [];

  constructor(private readonly clock: () => number = () => Date.now()) {}

  add(text: string): void {
    const clean = scrubbed(text).trim();
    if (!clean) return;
    this.entries.push({ at: this.clock(), text: clean.length > ENTRY_MAX_CHARS ? `${clean.slice(0, ENTRY_MAX_CHARS - 1)}…` : clean });
    if (this.entries.length > MAX_ENTRIES) this.entries.splice(0, this.entries.length - MAX_ENTRIES);
  }

  get count(): number {
    return this.entries.length;
  }

  /** "[18:00:01] TypeError: …", oldest first, at most 8,000 characters: the newest kept when it's too long. */
  note(): string {
    const lines: string[] = [];
    let length = 0;
    for (const entry of [...this.entries].reverse()) {
      const line = `[${new Date(entry.at).toISOString().slice(11, 19)}] ${entry.text}`;
      if (length + line.length + 1 > NOTE_MAX_CHARS) break;
      lines.unshift(line);
      length += line.length + 1;
    }
    return lines.join("\n");
  }
}

/** The tab's own list, filled by `captureErrors` from the start (main.tsx). */
export const recentErrors = new RecentErrors();

interface ErrorSource {
  addEventListener(type: "error" | "unhandledrejection", listener: (event: Event) => void): void;
  removeEventListener(type: "error" | "unhandledrejection", listener: (event: Event) => void): void;
}

/** Listens for uncaught errors and rejections and wraps `console.error`; the returned function undoes it. */
export function captureErrors(target: ErrorSource, output: Pick<Console, "error">, into: RecentErrors = recentErrors): () => void {
  const onError = (event: Event) => {
    const { error, message } = event as ErrorEvent;
    into.add(error !== undefined && error !== null ? describe(error) : String(message ?? "Error"));
  };
  const onRejection = (event: Event) => into.add(`Unhandled rejection: ${describe((event as PromiseRejectionEvent).reason)}`);
  const original = output.error;
  output.error = (...args: unknown[]) => {
    into.add(args.map(describe).join(" "));
    original.apply(output, args);
  };
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
    output.error = original;
  };
}
