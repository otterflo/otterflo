// What a built-in lookup does for one caller (contracts/lookups.md, "Spend and the cap"): check the
// input, hold the call's worst case from the monthly cap and the budgets, call the lookup service,
// read its answer without trusting it, and charge what it cost, never more than the hold.
// Framework-free: the service (services/lookups.service.ts) gives it the backend, the prices, the
// spend and the resolver.
import { holdMicros, type LookupEntry, type LookupPrice, lookupById } from '@otterflo/lookups';
import type { Resolve } from '../../model-providers/lib/private-endpoints.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { checkWebAddress, type LookupGate } from '../../web-tools/lib/web-address.js';
import { WebServiceError } from '../../web-tools/lib/web-wire.js';
import type { LookupBackend } from './lookup-client.js';
import type { LookupToolset } from './lookup-tools.js';
import { checkLookupInput } from './lookup-tools.js';
import { centsOf, LOOKUP_LONG_TIMEOUT_MS, LOOKUP_NOTE, LOOKUP_TIMEOUT_MS, lookupRefusal, readLookupAnswer } from './lookup-wire.js';

/** A call's hold, from the cap and the budgets (their refusals throw), then settled once. */
export interface LookupSpend {
  hold(entry: LookupEntry, holdMicros: number): Promise<LookupHold>;
}

export interface LookupHold {
  /** Charges `spentMicros` (null: the call didn't answer, nothing is charged and no call counted), and lets the hold go. */
  settle(spentMicros: number | null): Promise<void>;
}

export interface LookupToolsetOptions {
  backend: LookupBackend;
  workspaceId: string;
  /** Hosted only: the person the calls are for. A self-hosted server sends none. */
  userId: string | null;
  hosted: boolean;
  /** Which lookups this caller has now: the listed ones. A call to another is refused. */
  listed: ReadonlySet<string>;
  /** A lookup's price now: the service's, else the catalog's; null when it has none. */
  priceOf(entry: LookupEntry): LookupPrice | null;
  spend: LookupSpend;
  resolve: Resolve;
  /** The address lookups' gate; the API's own unless a test gives one. */
  lookups?: LookupGate;
  signal?: AbortSignal;
  /** The service's price went up: availability is read again. */
  onPriceChanged?: () => void;
  /** Hears what went wrong in a way the agent can't act on: a settle that failed, an answer that couldn't be read. */
  onProblem?: (message: string) => void;
}

/** Lookups that read a page the caller names: its address is checked here first. */
const READS_ADDRESS: ReadonlySet<string> = new Set(['site_crawl', 'site_audit', 'page_check']);
/** Lookups that wait on a browser, an assistant, many searches or several sources in turn. */
const SLOW: ReadonlySet<string> = new Set([
  'site_audit',
  'page_check',
  'rank_check',
  'ai_answer',
  'local_rankings',
  'creator_search',
  'brand_mentions',
  'phone_find',
  'local_leads',
  'recent_funding',
  'hiring_companies',
]);

/** How long a call may take: longer for a crawl that reads pages, a deep answer and the slow lookups. */
export function timeoutFor(entry: LookupEntry, input: Record<string, unknown>): number {
  if (SLOW.has(entry.id)) return LOOKUP_LONG_TIMEOUT_MS;
  if (entry.id === 'site_crawl' && input.mode === 'pages') return LOOKUP_LONG_TIMEOUT_MS;
  if (entry.id === 'web_answer' && input.depth === 'deep') return LOOKUP_LONG_TIMEOUT_MS;
  return LOOKUP_TIMEOUT_MS;
}

export function createLookupToolset(options: LookupToolsetOptions): LookupToolset {
  const own = options.backend.kind === 'own';
  const person = options.hosted && options.userId ? { userId: options.userId } : {};

  return {
    async call(lookup, raw) {
      const entry = lookupById(lookup);
      if (!entry || entry.webTool || !options.listed.has(lookup)) throw new ToolError(`${entry?.title ?? lookup} isn't available here.`, 'unavailable');
      // Checked before anything is held or sent: a refusal costs nothing.
      const checked = checkLookupInput(entry, raw);
      if ('problem' in checked) throw new ToolError(`That lookup couldn't run with those inputs: ${checked.problem}`, 'invalid');
      const input = checked.input;
      let url: string | undefined;
      if (READS_ADDRESS.has(entry.id) && typeof input.url === 'string') {
        const address = await checkWebAddress(input.url, options.resolve, options.lookups);
        if ('problem' in address) {
          throw new ToolError(address.problem.message, address.problem.kind === 'busy' ? 'rate_limited' : address.problem.kind === 'not_found' ? 'not_found' : 'invalid');
        }
        // What goes out is the address as this server parsed and checked it.
        input.url = address.href;
        url = address.href;
      }
      const price = options.priceOf(entry);
      if (!price) throw new ToolError("That lookup isn't available on this server yet.", 'unavailable');
      const hold = holdMicros(entry, price, input);
      const held = await options.spend.hold(entry, hold);
      let spent: number | null = null;
      try {
        let body: unknown;
        try {
          body = await options.backend.call(entry.id, { input, maxCostMicros: hold, ...person }, { workspaceId: options.workspaceId, signal: options.signal }, timeoutFor(entry, input));
        } catch (error) {
          if (options.signal?.aborted) throw new ToolError('The call stopped: the agent hung up.', 'canceled');
          if (!(error instanceof WebServiceError)) throw error;
          if (error.code === 'price_changed') options.onPriceChanged?.();
          if (error.code === 'invalid' && error.details?.reason !== 'input_refused') {
            options.onProblem?.(`The lookup service refused a ${entry.id} call as invalid${error.requestId ? ` (request ${error.requestId})` : ''}.`);
          }
          const refusal = lookupRefusal(error, { hosted: options.hosted, own, ...(url ? { url } : {}) });
          throw new ToolError(refusal.words, refusal.code);
        }
        let read;
        try {
          read = readLookupAnswer(entry, input, body);
        } catch (error) {
          options.onProblem?.(`The lookup service's ${entry.id} answer couldn't be read: ${error instanceof Error ? error.message : String(error)}`);
          throw new ToolError("That lookup can't be reached right now. Try again in a few minutes.", 'unavailable');
        }
        // A charge is never more than the hold.
        spent = Math.min(read.costMicros, hold);
        return { ...read.answer, costCents: centsOf(spent), note: LOOKUP_NOTE };
      } finally {
        await held.settle(spent).catch((error: unknown) => options.onProblem?.(`A ${entry.id} call's spend wasn't settled: ${error instanceof Error ? error.message : String(error)}`));
      }
    },
  };
}
