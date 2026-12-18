// What an error report may carry (contracts/product-api.md, "Error tracking"): text with every
// token-shaped run, the server's own secrets, query strings, credentials in headers and email
// addresses taken out, and facts that are scalars only, none under a secret's name. Framework-free.
import { maskAnthropicTokens, namesSecret } from '@otterflo/policy';
import { entropyPerChar, redactSecrets } from '../../memory/lib/never-store.js';

/** What a removed run becomes. */
export const SCRUBBED = '[redacted]';
/** The most of an error's message a report keeps. */
export const MESSAGE_MAX_CHARS = 2_000;
/** The most of a stack a report keeps. */
export const STACK_MAX_CHARS = 12_000;
/** The most of one fact's text a report keeps. */
export const FACT_MAX_CHARS = 1_000;

/** A value of the environment shorter than this isn't looked for: it would match ordinary words. */
const MIN_SECRET_CHARS = 8;
/** Names of settings whose values are secrets (`BETTER_AUTH_SECRET`, `DATABASE_URL` with its login, `SMTP_URL`). */
const SECRET_SETTING = /(SECRET|TOKEN|KEY|PASSWORD|PEPPER|_URL$|_KEYS$|_DSN$)/;
/** Settings that are addresses, not secrets, and appear in stacks and messages on purpose. */
const PLAIN_SETTING = /^(API_PUBLIC_URL|WEB_URL|STORAGE_PUBLIC_URL|STORAGE_INTERNAL_URL|API_INTERNAL_URL|API_INSTANCE_URL|RENDERER_URL|OTTERFLO_CLOUD_URL|OTTERFLO_CLOUD_WEB_URL|GIT_PROXY_PUBLIC_URL|POSTHOG_HOST|TURNSTILE_VERIFY_URL|TURNSTILE_SITE_KEY|REDIS_URL)$/;

/**
 * The secrets this process holds in its environment (keys, tokens, database and mail URLs): each
 * is taken out of a report wherever it shows, whatever its shape.
 */
export function environmentSecrets(env: Record<string, string | undefined>): string[] {
  const found = new Set<string>();
  for (const [name, value] of Object.entries(env)) {
    if (!value || value.length < MIN_SECRET_CHARS || PLAIN_SETTING.test(name) || !SECRET_SETTING.test(name)) continue;
    found.add(value);
    // A URL's password alone, as a driver's error may quote it.
    const password = /^[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:([^\s/@]+)@/i.exec(value)?.[1];
    if (password && password.length >= MIN_SECRET_CHARS) found.add(password);
    // A list of keys (`ENCRYPTION_KEYS`, a token list): each entry too.
    for (const part of value.split(/[,\s]+/)) if (part.length >= MIN_SECRET_CHARS) found.add(part);
  }
  // Longest first, so a value never leaves part of a longer one behind.
  return [...found].sort((a, b) => b.length - a.length);
}

/** A query string after a path or a URL (`?token=…&code=…`): never kept. */
const QUERY = /\?[^\s#"'`]*=[^\s#"'`]*/g;
/** `Authorization: Bearer …`, `Cookie: …` and the like, to the end of the line. */
const HEADER_LINE = /\b(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-turnstile-token)\b(\s*[:=]\s*)[^\r\n]*/gi;
/** A scheme and its credential: `Bearer abc…`, `Basic abc…`, `token abc…`. */
const SCHEME = /\b(bearer|basic|token)(\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
/** `password=…`, `secret: …`, `api_key=…`: the value. */
const NAMED_VALUE = /\b(pass(?:word|wd)?|secret|client[_-]?secret|api[_-]?key|access[_-]?key|private[_-]?key|refresh[_-]?token|access[_-]?token|token)(["']?\s*[:=]\s*["']?)[^\s"',;&)}\]]{3,}/gi;
/** Email addresses: reports carry ids, never addresses. */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** A run of 24 or more letters, digits, `-` and `_`: taken out when it mixes cases and digits and looks random. */
const RANDOM_RUN = /[A-Za-z0-9_-]{24,}/g;

function randomLooking(run: string): boolean {
  return /[A-Z]/.test(run) && /[a-z]/.test(run) && /\d/.test(run) && entropyPerChar(run) > 3.5;
}

/** At most `max` characters, "…" last when something was cut. */
function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * `text` as a report may carry it: the known secrets and every key-shaped run (memory's
 * `redactSecrets`: API keys, GitHub and Otterflo tokens, JWTs, private keys, a URL's password),
 * Anthropic credentials, query strings, credential headers and values, email addresses and random
 * runs taken out, then clipped to `max`.
 */
export function scrubText(text: string, secrets: readonly string[] = [], max = MESSAGE_MAX_CHARS): string {
  let out = redactSecrets(text, secrets);
  out = maskAnthropicTokens(out);
  out = out
    .replace(HEADER_LINE, (_match, name: string, sep: string) => `${name}${sep}${SCRUBBED}`)
    .replace(SCHEME, (_match, scheme: string, space: string) => `${scheme}${space}${SCRUBBED}`)
    .replace(NAMED_VALUE, (_match, name: string, sep: string) => `${name}${sep}${SCRUBBED}`)
    .replace(QUERY, '?…')
    .replace(EMAIL, '[email]')
    .replace(RANDOM_RUN, (run) => (randomLooking(run) ? SCRUBBED : run));
  return clip(out, max);
}

/** A fact a report may carry: a scalar, or a list of them (a GraphQL error's path). */
export type FactValue = string | number | boolean | null | undefined | ReadonlyArray<string | number>;
export type Facts = Record<string, FactValue>;

/**
 * The facts as a report carries them: none under a secret's name (`token`, `authorization`,
 * `password`, the policy package's list), text scrubbed and clipped, lists joined with `.`,
 * anything else (objects, bodies, buffers) dropped.
 */
export function scrubFacts(facts: Record<string, unknown>, secrets: readonly string[] = []): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(facts)) {
    if (value === undefined || namesSecret(key) || /^(body|headers?|cookies?|query|prompt|content|text)$/i.test(key)) continue;
    if (value === null || typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'number') out[key] = Number.isFinite(value) ? value : null;
    else if (typeof value === 'string') out[key] = scrubText(value, secrets, FACT_MAX_CHARS);
    else if (Array.isArray(value) && value.every((part) => typeof part === 'string' || typeof part === 'number')) {
      out[key] = scrubText(value.join('.'), secrets, FACT_MAX_CHARS);
    }
  }
  return out;
}

/** An error as a report sends it: its class, its message and its stack, all scrubbed; causes to three deep. */
export interface ScrubbedError {
  name: string;
  message: string;
  stack: string | null;
  cause: ScrubbedError | null;
}

export function scrubError(error: unknown, secrets: readonly string[] = [], depth = 0): ScrubbedError {
  if (error instanceof Error) {
    const name = error.name && error.name !== 'Error' ? error.name : error.constructor?.name || 'Error';
    const cause = depth < 3 && error.cause !== undefined && error.cause !== null ? scrubError(error.cause, secrets, depth + 1) : null;
    return {
      name: clip(name, 200),
      message: scrubText(error.message ?? '', secrets),
      stack: error.stack ? scrubText(error.stack, secrets, STACK_MAX_CHARS) : null,
      cause,
    };
  }
  const text = typeof error === 'string' ? error : describeValue(error);
  return { name: typeof error === 'string' ? 'Error' : typeof error, message: scrubText(text, secrets), stack: null, cause: null };
}

function describeValue(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** A plain Error with the scrubbed parts, the only kind of error a report hands to PostHog's library. */
export function asError(scrubbed: ScrubbedError): Error {
  const error = new Error(scrubbed.message, scrubbed.cause ? { cause: asError(scrubbed.cause) } : undefined);
  Object.defineProperty(error, 'name', { value: scrubbed.name, enumerable: false, configurable: true, writable: true });
  // Without a stack of its own, the report shows none rather than this line's.
  error.stack = scrubbed.stack ?? `${scrubbed.name}: ${scrubbed.message}`;
  return error;
}
