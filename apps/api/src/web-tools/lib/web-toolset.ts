// What web_search and web_fetch do for one caller (contracts/web-tools.md): check the address, hold
// the call's price from the budgets, call the web service, read its answer without trusting its
// sizes, check where a page was read, and charge the price only for an answer. Framework-free: the
// service (services/web-tools.service.ts) gives it the web service, the budgets and the resolver.
import { readPlanLimit } from '../../cloud/lib/plan-limits.js';
import type { Resolve } from '../../model-providers/lib/private-endpoints.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { redirectProblem, shownHost, webAddressProblem } from './web-address.js';
import type { WebBackend } from './web-client.js';
import type { WebToolset } from './web-tools.js';
import { FETCH_MAX_CHARS, type FetchedPage, type FetchFormat, readFetchAnswer, readSearchAnswer, refusalWords, SEARCH_LIMIT_DEFAULT, SEARCH_LIMIT_MAX, type SearchResult, WebServiceError } from './web-wire.js';

/** A call's price, held before it goes out (the budgets' refusal throws), then settled once. */
export interface WebSpend {
  hold(tool: 'web_search' | 'web_fetch', cents: number): Promise<WebHold>;
}

export interface WebHold {
  /** Charges the price when the call answered (`answered`), else lets the hold go. */
  settle(answered: boolean): Promise<void>;
}

export interface WebToolsetOptions {
  backend: WebBackend;
  workspaceId: string;
  /** Hosted only: the person the calls are for (the cloud's person allowance). A self-hosted server sends none. */
  userId: string | null;
  hosted: boolean;
  prices: { searchCents: number; fetchCents: number };
  spend: WebSpend;
  resolve: Resolve;
  signal?: AbortSignal;
  /** Hears what went wrong in a way the agent can't act on: a settle that failed, an answer that couldn't be read. */
  onProblem?: (message: string) => void;
}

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

  return {
    async search(input): Promise<{ query: string; results: SearchResult[] }> {
      const query = input.query.trim();
      if (!query) throw new ToolError('Say what to search for.', 'invalid');
      const limit = Math.min(Math.max(Math.trunc(input.limit ?? SEARCH_LIMIT_DEFAULT), 1), SEARCH_LIMIT_MAX);
      return charged('web_search', options.prices.searchCents, async () => {
        let answer: unknown;
        try {
          answer = await options.backend.search({ query, limit, ...person }, context);
          return { query, results: readSearchAnswer(answer, limit) };
        } catch (error) {
          if (!(error instanceof WebServiceError)) throw failure(error, options.signal);
          if (error.code === 'bad_answer') options.onProblem?.("The web service's search answer couldn't be read.");
          throw refusal(error, { tool: 'web_search', hosted: options.hosted, own: options.backend.kind === 'own' });
        }
      });
    },

    async fetch(input): Promise<FetchedPage> {
      const url = input.url.trim();
      const format: FetchFormat = input.format === 'text' ? 'text' : 'markdown';
      // Checked before anything is held or sent: a refusal costs nothing.
      const problem = await webAddressProblem(url, options.resolve);
      if (problem) throw new ToolError(problem.message, problem.kind === 'not_found' ? 'not_found' : 'private_address');
      return charged('web_fetch', options.prices.fetchCents, async () => {
        let page: FetchedPage;
        try {
          page = readFetchAnswer(await options.backend.fetch({ url, format, maxChars: FETCH_MAX_CHARS, ...person }, context), { url, format });
        } catch (error) {
          if (!(error instanceof WebServiceError)) throw failure(error, options.signal);
          if (error.code === 'bad_answer') options.onProblem?.("The web service's fetch answer couldn't be read.");
          throw refusal(error, { tool: 'web_fetch', url, hosted: options.hosted, own: options.backend.kind === 'own' });
        }
        // Where the page was read, and the hops on the way: nothing read at a private address reaches the agent.
        const after = await redirectProblem([...page.redirects, page.finalUrl], options.resolve);
        if (after) {
          const what = after.kind === 'internal_name' ? 'an internal address' : after.kind === 'private_network' ? 'on a private network' : 'not an address that is read';
          throw new ToolError(`${shownHost(url)} redirected to ${after.host ?? 'another address'}, which is ${what}, so the page isn't read.`, 'private_address');
        }
        return page;
      });
    },
  };
}
