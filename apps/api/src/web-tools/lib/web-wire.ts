// The wire between the API and the web service (contracts/web-tools.md, "The wire"), the same for
// Otterflo Cloud's and a server's own: the bodies, reading the answers without trusting their
// sizes, and the refusals in the agent's words. Framework-free.
import { type PlanLimitDetails, resetsOn } from '../../cloud/lib/plan-limits.js';
import { shownHost } from './web-address.js';

/** The most results a search answers, and how many when the agent doesn't say. */
export const SEARCH_LIMIT_MAX = 20;
export const SEARCH_LIMIT_DEFAULT = 10;
/** A search is priced per this many results, blocks rounded up from its limit (contracts/web-tools.md, "Spend"). */
export const SEARCH_PRICE_PER = 10;
/** A query's length. */
export const QUERY_MAX = 400;
/** A result's title, snippet and address, at most. */
export const TITLE_MAX = 300;
export const SNIPPET_MAX = 500;
export const RESULT_URL_MAX = 2048;
/** The most of a page web_fetch answers, in characters. */
export const FETCH_MAX_CHARS = 50_000;

/** How long each call may take, the web service's own time included. */
export const SEARCH_TIMEOUT_MS = 20_000;
export const FETCH_TIMEOUT_MS = 45_000;

export type FetchFormat = 'markdown' | 'text';

export interface SearchBody {
  query: string;
  limit: number;
  /** Hosted only: the person the call is for. */
  userId?: string;
}

export interface FetchBody {
  url: string;
  format: FetchFormat;
  maxChars: number;
  userId?: string;
}

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface FetchedPage {
  url: string;
  finalUrl: string;
  redirects: string[];
  title: string | null;
  format: FetchFormat;
  content: string;
  truncated: boolean;
}

/** The line a cut page ends with. */
export const TRUNCATED_LINE = `[Truncated: the page is longer than ${FETCH_MAX_CHARS.toLocaleString('en-US')} characters.]`;

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** One line of at most `max` characters, cut with "…". */
export function oneLine(text: string, max: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max - 1).trimEnd()}…` : single;
}

const isWebUrl = (value: string): boolean => {
  if (value.length > RESULT_URL_MAX) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

/** A search's answer, cut to what the tool promises: at most `limit` results with an http(s) url, titles and snippets cut. */
export function readSearchAnswer(body: unknown, limit: number): SearchResult[] {
  const results = body && typeof body === 'object' ? (body as { results?: unknown }).results : null;
  if (!Array.isArray(results)) throw new WebServiceError(0, 'bad_answer', "The web service's answer couldn't be read.");
  const read: SearchResult[] = [];
  for (const item of results) {
    if (read.length >= limit) break;
    if (!item || typeof item !== 'object') continue;
    const url = str((item as { url?: unknown }).url)?.trim() ?? '';
    if (!isWebUrl(url)) continue;
    read.push({
      title: oneLine(str((item as { title?: unknown }).title) ?? '', TITLE_MAX) || shownHost(url),
      url,
      snippet: oneLine(str((item as { snippet?: unknown }).snippet) ?? '', SNIPPET_MAX),
    });
  }
  return read;
}

/** A page cut at `max` characters, whole code points only. */
export function cutText(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  let end = max;
  // Never split a surrogate pair.
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), cut: true };
}

/** A fetch's answer, its content cut at FETCH_MAX_CHARS whatever the service sent. */
export function readFetchAnswer(body: unknown, asked: { url: string; format: FetchFormat }): FetchedPage {
  const answer = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  const content = str(answer?.content);
  if (!answer || content === null) throw new WebServiceError(0, 'bad_answer', "The web service's answer couldn't be read.");
  const finalUrl = str(answer.finalUrl)?.trim() || asked.url;
  const redirects = Array.isArray(answer.redirects) ? answer.redirects.filter((hop): hop is string => typeof hop === 'string').slice(0, 20) : [];
  const title = str(answer.title);
  const { text, cut } = cutText(content, FETCH_MAX_CHARS);
  return {
    url: asked.url,
    finalUrl,
    redirects,
    title: title ? oneLine(title, TITLE_MAX) || null : null,
    format: answer.format === 'text' || answer.format === 'markdown' ? answer.format : asked.format,
    content: text,
    truncated: cut || answer.truncated === true,
  };
}

/** A refusal or failure from the web service. Never carries a token. */
export class WebServiceError extends Error {
  constructor(
    /** The HTTP status; 0 when nothing (or nothing readable) answered. */
    readonly status: number,
    /** The wire's code: `private_address`, `fetch_failed`, `plan_limit`, `rate_limited`, `unavailable`…; `unreachable` and `bad_answer` are the API's own. */
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> | null = null,
    /** The service's id for the request (`Otterflo-Request-Id`), for support and the logs. */
    readonly requestId: string | null = null,
  ) {
    super(message);
    this.name = 'WebServiceError';
  }
}

/** Why the web service refused an address (`private_address`'s `details.reason`). */
export type AddressRefusal = 'internal_name' | 'private_network' | 'scheme' | 'port' | 'credentials';

/** `private_address` in words, by its reason, as the service words it: a port isn't a private network. */
export function addressRefusalWords(reason: string, host: string | null, redirected: boolean): string {
  const at = host || 'That address';
  switch (reason as AddressRefusal) {
    case 'internal_name':
      return redirected ? `The page redirected to ${at}, an internal address, so it isn't read.` : `${at} is an internal address, so it isn't read.`;
    case 'scheme':
      return redirected ? "The page redirected to an address that isn't http or https, so it isn't read." : 'Only http and https addresses are read.';
    case 'port':
      return redirected ? 'The page redirected to a port other than 80 or 443, so it isn\'t read.' : 'Only addresses on port 80 or 443 are read.';
    case 'credentials':
      return redirected ? 'The page redirected to an address with a user name or password, so it isn\'t read.' : 'Addresses with a user name or password are not read.';
    default:
      return redirected ? `The page redirected to ${at}, on a private network, so it isn't read.` : `${at} is on a private network, so it isn't read.`;
  }
}

/** Why a page couldn't be read (`fetch_failed`'s `details.reason`). */
export type FetchFailure = 'blocked' | 'not_found' | 'timeout' | 'too_large' | 'unsupported' | 'unreachable';

/** The agent's words for a web service's refusal, for a call on `url` (web_fetch) or a search. */
export function refusalWords(error: WebServiceError, call: { tool: 'web_search' | 'web_fetch'; url?: string; hosted: boolean; own?: boolean; planLimit?: PlanLimitDetails }): string {
  const host = call.url ? shownHost(call.url) : null;
  switch (error.code) {
    case 'private_address': {
      const at = typeof error.details?.host === 'string' && error.details.host ? error.details.host : host;
      return addressRefusalWords(String(error.details?.reason ?? 'private_network'), at, error.details?.redirected === true);
    }
    case 'fetch_failed':
      return fetchFailedWords(String(error.details?.reason ?? ''), call.url ?? '');
    case 'plan_limit':
      return planLimitWords(call.planLimit ?? { scope: 'payer', resetsAt: null, mode: null }, call.hosted);
    case 'rate_limited':
      return 'Too many web calls at once. Wait a minute and try again.';
    case 'invalid':
      return error.details?.reason === 'query_refused' ? "The web service couldn't run that search. Try other words." : 'Something went wrong. Try again.';
    case 'unauthorized':
    case 'instance_revoked':
    case 'server_mismatch':
    case 'service_off':
    case 'not_linked':
    case 'upgrade_required':
      // A server's own service refusing its token says nothing about Otterflo Cloud.
      return call.own ? 'The web service can’t be used right now: it refused this server’s credentials.' : 'The web service can’t be used right now. A server admin can check Settings › Otterflo Cloud.';
    default:
      return 'The web service can’t be reached right now. Try again in a few minutes.';
  }
}

/** "acme.example refused to show the page.", "https://acme.example/x doesn't exist (404).", … */
export function fetchFailedWords(reason: string, url: string): string {
  const host = url ? shownHost(url) : 'The site';
  switch (reason as FetchFailure) {
    case 'blocked':
      return `${host} refused to show the page.`;
    case 'not_found':
      return `${url || 'That page'} doesn't exist (404).`;
    case 'timeout':
      return `${host} took too long to answer.`;
    case 'too_large':
      return 'The page is too large to read.';
    case 'unsupported':
      return "That address isn't a page that can be read: it's another kind of file.";
    default:
      return `${host} couldn't be reached.`;
  }
}

/**
 * A used-up allowance, as the plan's words say it for the web tools: the same allowance as cloud
 * models. `what` is what the allowance covers besides models, for the agent's words: web searches
 * for the web tools, lookups for the built-in lookups.
 */
export function planLimitWords(details: PlanLimitDetails, hosted: boolean, what = 'web searches'): string {
  const included = `${what} included`;
  if (details.scope === 'deployment') return `Otterflo's included AI, ${included}, has reached today's limit for everyone. It resets at midnight UTC.`;
  if (details.mode === 'billing') {
    return hosted
      ? `This workspace's included AI, ${included}, is used up for this period. Add AI credit to keep going.`
      : `This server's Otterflo account has used its included AI, ${included}, for this period. A server admin can add AI credit or change the plan on app.otterflo.com.`;
  }
  const on = details.resetsAt ? `on ${resetsOn(details.resetsAt)}` : 'on the 1st';
  if (details.scope === 'person') return `You've used this month's included AI, ${included}, across your workspaces. It resets ${on}.`;
  if (details.scope === 'share') return `${hosted ? 'This workspace has' : "This server's Otterflo account has"} used its share of today's included AI, ${included}. It resets at midnight UTC.`;
  return `${hosted ? 'This workspace has' : "This server's Otterflo account has"} used this month's included AI, ${included}. It resets ${on}.`;
}
