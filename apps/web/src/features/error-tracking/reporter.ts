/**
 * The web app's error reporter, loaded only when the server reports errors (start.ts). Each report
 * is the error's class, message and stack, scrubbed here and again by the API, the route's pattern
 * (never its path) and the open workspace's id; the person comes from the session on the server.
 * Nothing else of the page: no clicks, text, page views, screens or files.
 */
import { scrubbed } from "@/features/feedback/console-note";

export type ErrorSource = "error" | "rejection" | "boundary";

/** Where the app is when an error happens. */
export interface RouteFacts {
  /** The route's pattern: `/w/$workspace/files/$`. */
  route: string | null;
  workspaceId: string | null;
}

export type Reporter = (source: ErrorSource, error: unknown) => void;

export interface ReporterOptions {
  apiUrl: string;
  route: () => RouteFacts;
  /** Sends one report; never throws. A test's stand-in. */
  post?: (url: string, body: string) => Promise<void>;
  clock?: () => number;
}

/** The API's limits (BrowserErrorReportDto). */
const NAME_MAX = 200;
const MESSAGE_MAX = 4_000;
const STACK_MAX = 16_000;
/** Reports one tab sends at most. */
const MAX_REPORTS = 30;
/** The same error again within this long is not sent again. */
const REPEAT_MS = 60_000;

/** Token shapes beside console-note's: GitHub's, JWTs, Anthropic's, private keys and email addresses. */
const SHAPES: ReadonlyArray<[RegExp, string]> = [
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[redacted]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "[redacted]"],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, "[redacted]"],
  [/\beyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g, "[redacted]"],
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, "[redacted]"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/gi, "[redacted]@"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, "[email]"],
];

/** Text as a report may carry it, at most `max` characters. */
export function scrubReport(text: string, max: number): string {
  let out = scrubbed(text);
  for (const [shape, mask] of SHAPES) out = out.replace(shape, mask);
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

/** The body of `POST /v1/error-reports`. */
export function reportBody(source: ErrorSource, error: unknown, facts: RouteFacts) {
  const isError = error instanceof Error;
  const name = isError ? error.name || "Error" : typeof error === "string" ? "Error" : typeof error;
  const message = isError ? error.message : typeof error === "string" ? error : describe(error);
  const stack = isError && typeof error.stack === "string" ? error.stack : null;
  return {
    source,
    name: scrubReport(name, NAME_MAX),
    message: scrubReport(message, MESSAGE_MAX),
    stack: stack ? scrubReport(stack, STACK_MAX) : null,
    route: facts.route ? facts.route.slice(0, 300) : null,
    workspaceId: facts.workspaceId && /^[A-Za-z0-9_-]{1,64}$/.test(facts.workspaceId) ? facts.workspaceId : null,
  };
}

function describe(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Sends with the session's cookie. Not `keepalive`: a JSON post to the API's origin needs a CORS preflight, which some
 * browsers refuse for keepalive requests. Failures are dropped: a report never makes another error.
 */
async function send(url: string, body: string): Promise<void> {
  try {
    await fetch(url, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body });
  } catch {
    // Offline, or the server is away: the report is lost.
  }
}

export function createReporter(options: ReporterOptions): Reporter {
  const post = options.post ?? send;
  const clock = options.clock ?? (() => Date.now());
  const url = `${options.apiUrl}/v1/error-reports`;
  const lastSent = new Map<string, number>();
  let sent = 0;
  return (source, error) => {
    try {
      if (sent >= MAX_REPORTS) return;
      const body = reportBody(source, error, options.route());
      const key = `${body.name}\u0000${body.message}`;
      const now = clock();
      const last = lastSent.get(key);
      if (last !== undefined && now - last < REPEAT_MS) return;
      lastSent.set(key, now);
      sent += 1;
      void post(url, JSON.stringify(body));
    } catch {
      // Never an error of its own.
    }
  };
}

