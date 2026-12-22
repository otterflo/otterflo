// What web_search and web_fetch do for one caller (contracts/web-tools.md): check the address, hold
// the call's price from the budgets, call the web service, read its answer without trusting its
// sizes, check where a page was read, and charge the price only for an answer. Framework-free: the
// service (services/web-tools.service.ts) gives it the web service, the budgets and the resolver.
import { readPlanLimit } from '../../cloud/lib/plan-limits.js';
import type { Resolve } from '../../model-providers/lib/private-endpoints.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { checkWebAddress, type LookupGate, redirectProblem, shownHost } from './web-address.js';
import type { WebBackend } from './web-client.js';
import type { WebToolset } from './web-tools.js';
import { FETCH_MAX_CHARS, type FetchedPage, type FetchFormat, readFetchAnswer, readSearchAnswer, refusalWords, SEARCH_LIMIT_DEFAULT, SEARCH_LIMIT_MAX, SEARCH_PRICE_PER, type SearchResult, WebServiceError } from './web-wire.js';

/** A call's price, held before it goes out (the budgets' refusal throws), then settled once. */
export interface WebSpend {
  hold(tool: 'web_search' | 'web_fetch', cents: number): Promise<WebHold>;
}

export interface WebHold {
  /** Charges the price when the call answered (`answered`), else lets the hold go. */
  settle(answered: boolean): Promise<void>;
}

/** This caller's refused calls (lib/refused-calls.ts, keyed for it): past the limit, calls are turned away at once. */
export interface WebRefusals {
  over(): boolean;
  note(): void;
}

export interface WebToolsetOptions {
  backend: WebBackend;
  workspaceId: string;
  /** Hosted only: the person the calls are for (the cloud's person allowance). A self-hosted server sends none. */
  userId: string | null;
  hosted: boolean;
  /** searchCents per 10 results (from the clamped limit, blocks rounded up), fetchCents per page. */
  prices: { searchCents: number; fetchCents: number };
  spend: WebSpend;
  resolve: Resolve;
  /** The lookups' gate; the API's own unless a test gives one. */
  lookups?: LookupGate;
  refusals?: WebRefusals;
  signal?: AbortSignal;
  /** Hears what went wrong in a way the agent can't act on: a settle that failed, an answer that couldn't be read, a call refused as invalid. */
  onProblem?: (message: string) => void;
}

/** Refusals that count against the caller (WebRefusals): its addresses and its inputs, never a page's or a budget's trouble. */
const COUNTED_REFUSALS: ReadonlySet<string> = new Set(['private_address', 'not_found', 'invalid']);

/** What went wrong with a call, for the agent: a web service's refusal in words, or the agent's own hang-up. */
function failure(error: unknown, signal: AbortSignal | undefined): unknown {
  // The agent stopped waiting: nobody reads the answer, and nothing is wrong to log.
  if (signal?.aborted) return new ToolError('The call stopped: the agent hung up.', 'canceled');
  return error;
}

/** A web service's refusal as the agent's tool error, with the wire's code beside it. */
function refusal(error: WebServiceError, call: { tool: 'web_search' | 'web_fetch'; url?: string; hosted: boolean; own: boolean }): ToolError {
  const words = refusalWords(error, { ...call, ...(error.code === 'plan_limit' ? { planLimit: readPlanLimit(error.details) } : {}) });
  return new ToolError(words, error.code === 'bad_answer' ? 'unavailable' : error.code);
}

export function createWebToolset(options: WebToolsetOptions): WebToolset {
  const context = { workspaceId: options.workspaceId, signal: options.signal };
  const person = options.hosted && options.userId ? { userId: options.userId } : {};
  const own = options.backend.kind === 'own';

  /** Runs one call between its hold and its settle: charged only when `work` answers. */
  async function charged<T>(tool: 'web_search' | 'web_fetch', cents: number, work: () => Promise<T>): Promise<T> {
    const hold = await options.spend.hold(tool, cents);
    let answered = false;
    try {
      const result = await work();
      answered = true;
      return result;
    } finally {
      await hold.settle(answered).catch((error: unknown) => options.onProblem?.(`A ${tool} call's spend wasn't settled: ${error instanceof Error ? error.message : String(error)}`));
    }
  }

  /** The web service's refusal for the agent; an answer it couldn't read or a call it found invalid is logged as the bug it is. */
  function refused(error: WebServiceError, tool: 'web_search' | 'web_fetch', url?: string): ToolError {
    const request = error.requestId ? ` (request ${error.requestId})` : '';
    if (error.code === 'bad_answer') options.onProblem?.(`The web service's ${tool} answer couldn't be read.`);
    // A body the service calls invalid is a bug on one side or the other; a search it couldn't run is the query's.
    if (error.code === 'invalid' && error.details?.reason !== 'query_refused') options.onProblem?.(`The web service refused a ${tool} call as invalid${request}: a bug in the API or the service.`);
    return refusal(error, { tool, ...(url ? { url } : {}), hosted: options.hosted, own });
  }

  /** Runs a tool, turning a caller with too many refused calls away first, and counting this call's refusal. */
  async function counted<T>(work: () => Promise<T>): Promise<T> {
    if (options.refusals?.over()) throw new ToolError("Too many of this agent's web calls were refused. Wait a minute and try again.", 'rate_limited');
    try {
      return await work();
    } catch (error) {
      if (error instanceof ToolError && error.code && COUNTED_REFUSALS.has(error.code)) options.refusals?.note();
      throw error;
    }
  }

  return {
    search: (input): Promise<{ query: string; results: SearchResult[] }> =>
      counted(async () => {
        const query = input.query.trim();
        if (!query) throw new ToolError('Say what to search for.', 'invalid');
        const limit = Math.min(Math.max(Math.trunc(input.limit ?? SEARCH_LIMIT_DEFAULT), 1), SEARCH_LIMIT_MAX);
        // Priced per 10 results: a search for up to 10 is one block, 11 to 20 two.
        return charged('web_search', options.prices.searchCents * Math.ceil(limit / SEARCH_PRICE_PER), async () => {
          try {
            const answer = await options.backend.search({ query, limit, ...person }, context);
            return { query, results: readSearchAnswer(answer, limit) };
          } catch (error) {
            if (!(error instanceof WebServiceError)) throw failure(error, options.signal);
            throw refused(error, 'web_search');
          }
        });
      }),

    fetch: (input): Promise<FetchedPage> =>
      counted(async () => {
        const asked = input.url.trim();
        const format: FetchFormat = input.format === 'text' ? 'text' : 'markdown';
        // Checked before anything is held or sent: a refusal costs nothing.
        const checked = await checkWebAddress(asked, options.resolve, options.lookups);
        if ('problem' in checked) {
          // Lookups all busy is the server's load, not the caller's address: it isn't counted against the caller.
          const code = checked.problem.kind === 'not_found' ? 'not_found' : checked.problem.kind === 'busy' ? 'rate_limited' : 'private_address';
          throw new ToolError(checked.problem.message, code);
        }
        // What goes out is the address as this server parsed and checked it, never the agent's text as written.
        const url = checked.href;
        return charged('web_fetch', options.prices.fetchCents, async () => {
          let page: FetchedPage;
          try {
            page = readFetchAnswer(await options.backend.fetch({ url, format, maxChars: FETCH_MAX_CHARS, ...person }, context), { url, format });
          } catch (error) {
            if (!(error instanceof WebServiceError)) throw failure(error, options.signal);
            throw refused(error, 'web_fetch', url);
          }
          // Where the page was read, and the hops on the way: nothing read at a private address reaches the agent.
          // A server's own service is held to every hop resolving here; Otterflo Cloud's checks each hop itself.
          const after = await redirectProblem([...page.redirects, page.finalUrl], options.resolve, { strict: own, ...(options.lookups ? { gate: options.lookups } : {}) });
          if (after) {
            const what =
              after.kind === 'internal_name'
                ? 'an internal address'
                : after.kind === 'private_network'
                  ? 'on a private network'
                  : after.kind === 'not_found' || after.kind === 'busy'
                    ? 'an address this server could not look up'
                    : 'not an address that is read';
            throw new ToolError(`${shownHost(url)} redirected to ${after.host ?? 'another address'}, which is ${what}, so the page isn't read.`, 'private_address');
          }
          return page;
        });
      }),
  };
}
