import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { Resolve } from '../../../model-providers/lib/private-endpoints.js';
import { WebServiceError } from '../../../web-tools/lib/web-wire.js';
import type { LookupBackend } from '../lookup-client.js';
import { createLookupToolset, type LookupSpend, timeoutFor } from '../lookup-toolset.js';
import { LOOKUP_LONG_TIMEOUT_MS, LOOKUP_NOTE, LOOKUP_TIMEOUT_MS, type LookupCallBody } from '../lookup-wire.js';
import { lookupById } from '@otterflo/lookups';

const resolve: Resolve = async (host) => {
  if (host === 'private.acme.example') return ['10.0.0.7'];
  if (host.endsWith('.example')) return ['93.184.215.14'];
  throw new Error(`ENOTFOUND ${host}`);
};

/** A lookup service that answers what a test says, and records what it was sent. */
function backend(answer: (lookup: string, body: LookupCallBody) => unknown = () => ({ answer: { company: { name: 'Acme' }, found: true, nextCursor: null }, costMicros: 20_000, units: 1, cached: false })) {
  const sent: Array<{ lookup: string; body: LookupCallBody; timeoutMs: number }> = [];
  const service: LookupBackend = {
    kind: 'cloud',
    availability: async () => ({ version: 1, lookups: [] }),
    call: async (lookup, body, _context, timeoutMs) => {
      sent.push({ lookup, body, timeoutMs });
      return answer(lookup, body);
    },
  };
  return { service, sent };
}

/** The cap and the budgets, recording holds and settles (micros), and refusing when told. */
function spending(refuse: 'cap' | 'budget' | null = null) {
  const log: string[] = [];
  const spend: LookupSpend = {
    hold: async (entry, micros) => {
      if (refuse === 'cap') throw new ToolError("This workspace's lookups reached their $50.00 monthly cap. They start again on Jan 1.", 'budget');
      if (refuse === 'budget') throw new AppError('budget_spent', "Alex Morgan's budget for December is used up.", 403);
      log.push(`hold ${entry.id} ${micros}`);
      return { settle: async (spent) => void log.push(`settle ${entry.id} ${spent === null ? 'none' : spent}`) };
    },
  };
  return { spend, log };
}

const LISTED = new Set(['site_audit', 'page_check', 'company_lookup', 'people_search', 'site_crawl', 'web_answer', 'news_search', 'person_lookup']);

function toolset(service: LookupBackend, spend: LookupSpend, extra: { hosted?: boolean; onPriceChanged?: () => void; problems?: string[] } = {}) {
  return createLookupToolset({
    backend: service,
    workspaceId: 'ws-1',
    userId: 'user-1',
    hosted: extra.hosted ?? false,
    listed: LISTED,
    priceOf: (entry) => entry.price,
    spend,
    resolve,
    ...(extra.onPriceChanged ? { onPriceChanged: extra.onPriceChanged } : {}),
    onProblem: (message) => extra.problems?.push(message),
  });
}

describe('a lookup call (contracts/lookups.md, "Spend and the cap")', () => {
  it('checks the input, holds the worst case, calls the service and charges what it cost', async () => {
    const { service, sent } = backend();
    const { spend, log } = spending();
    expect(await toolset(service, spend).call('company_lookup', { company: 'acme.example' })).toEqual({ company: { name: 'Acme' }, found: true, nextCursor: null, costCents: 2, note: LOOKUP_NOTE });
    // Defaults filled; a self-hosted server never names its person.
    expect(sent).toEqual([{ lookup: 'company_lookup', body: { input: { company: 'acme.example', brand: true }, maxCostMicros: 20_000 }, timeoutMs: LOOKUP_TIMEOUT_MS }]);
    expect(log).toEqual(['hold company_lookup 20000', 'settle company_lookup 20000']);
  });

  it('holds blocks of results by the limit, and never charges more than the hold', async () => {
    const { service, sent } = backend(() => ({ answer: { people: [], found: true, nextCursor: null }, costMicros: 999_999 }));
    const { spend, log } = spending();
    const answer = await toolset(service, spend).call('people_search', { title: 'cto', limit: 25 });
    expect(sent[0]!.body.maxCostMicros).toBe(60_000);
    expect(answer.costCents).toBe(6);
    expect(log).toEqual(['hold people_search 60000', 'settle people_search 60000']);
  });

  it('charges nothing for found: false', async () => {
    const { service } = backend(() => ({ answer: { found: false, nextCursor: null }, costMicros: 0 }));
    const { spend, log } = spending();
    expect(await toolset(service, spend).call('person_lookup', { email: 'nobody@acme.example' })).toEqual({ found: false, nextCursor: null, costCents: 0, note: LOOKUP_NOTE });
    expect(log).toEqual(['hold person_lookup 40000', 'settle person_lookup 0']);
  });

  it('names the person to hosted Otterflo\'s own cloud only', async () => {
    const { service, sent } = backend();
    await toolset(service, spending().spend, { hosted: true }).call('company_lookup', { company: 'acme.example' });
    expect(sent[0]!.body.userId).toBe('user-1');
  });

  it('refuses a bad input, a lookup not listed and one not offered, holding nothing', async () => {
    const { service, sent } = backend();
    const { spend, log } = spending();
    const tools = toolset(service, spend);
    await expect(tools.call('company_lookup', {})).rejects.toMatchObject({ code: 'invalid', message: expect.stringMatching(/^That lookup couldn't run with those inputs: company: /) });
    await expect(tools.call('people_search', { limit: 5 })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('Give at least one of') });
    await expect(tools.call('flight_search', { from: 'AUS', to: 'SFO', departDate: '2027-01-10' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(tools.call('web_search', { query: 'x' })).rejects.toMatchObject({ code: 'unavailable' });
    expect(sent).toEqual([]);
    expect(log).toEqual([]);
  });

  it("checks site_crawl's address as web_fetch does, and sends the address as this server read it", async () => {
    const { service, sent } = backend(() => ({ answer: { urls: [], found: true, nextCursor: null }, costMicros: 2000 }));
    const { spend, log } = spending();
    const tools = toolset(service, spend);
    await expect(tools.call('site_crawl', { url: 'https://private.acme.example/' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(tools.call('site_crawl', { url: 'http://10.0.0.7/' })).rejects.toBeInstanceOf(ToolError);
    expect(log).toEqual([]);
    await tools.call('site_crawl', { url: 'https://ACME.example/docs', mode: 'pages', maxPages: 5 });
    expect(sent[0]).toMatchObject({ body: { input: { url: 'https://acme.example/docs', mode: 'pages', maxPages: 5 }, maxCostMicros: 10_000 }, timeoutMs: LOOKUP_LONG_TIMEOUT_MS });
  });

  it('checks the address of an audit and of a page check too', async () => {
    const { service, sent } = backend(() => ({ answer: { found: true, nextCursor: null }, costMicros: 150 }));
    const { spend, log } = spending();
    const tools = toolset(service, spend);
    await expect(tools.call('site_audit', { url: 'http://10.0.0.7/' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(tools.call('page_check', { url: 'https://private.acme.example/' })).rejects.toMatchObject({ code: 'invalid' });
    expect(log).toEqual([]);
    await tools.call('site_audit', { url: 'https://ACME.example', maxPages: 10 });
    expect(sent[0]).toMatchObject({ body: { input: { action: 'start', url: 'https://acme.example/', maxPages: 10 }, maxCostMicros: 1_500 }, timeoutMs: LOOKUP_LONG_TIMEOUT_MS });
    // Reading an audit names no address.
    await tools.call('site_audit', { action: 'issues', auditId: 'la_x' });
    expect(sent[1]).toMatchObject({ body: { input: { action: 'issues', auditId: 'la_x' }, maxCostMicros: 0 } });
  });

  it("passes the cap's and the budgets' refusals on, calling nothing", async () => {
    const { service, sent } = backend();
    await expect(toolset(service, spending('cap').spend).call('company_lookup', { company: 'acme.example' })).rejects.toMatchObject({ code: 'budget', message: expect.stringContaining('monthly cap') });
    await expect(toolset(service, spending('budget').spend).call('company_lookup', { company: 'acme.example' })).rejects.toBeInstanceOf(AppError);
    expect(sent).toEqual([]);
  });

  it("words the service's refusals, lets the hold go, and reads availability again after a price change", async () => {
    let priceChanged = 0;
    const failing = (error: WebServiceError) =>
      backend(() => {
        throw error;
      }).service;
    const { spend, log } = spending();
    await expect(
      toolset(failing(new WebServiceError(409, 'price_changed', 'x')), spend, {
        onPriceChanged: () => {
          priceChanged += 1;
        },
      }).call('company_lookup', { company: 'acme.example' }),
    ).rejects.toMatchObject({ code: 'unavailable', message: 'The price of this lookup just changed. Try again.' });
    expect(priceChanged).toBe(1);
    await expect(toolset(failing(new WebServiceError(429, 'rate_limited', 'x')), spend).call('company_lookup', { company: 'acme.example' })).rejects.toMatchObject({ code: 'rate_limited' });
    await expect(toolset(failing(new WebServiceError(404, 'not_found', 'x', { reason: 'not_found' })), spend).call('company_lookup', { company: 'acme.example' })).rejects.toMatchObject({ code: 'not_found' });
    expect(log).toEqual(['hold company_lookup 20000', 'settle company_lookup none', 'hold company_lookup 20000', 'settle company_lookup none', 'hold company_lookup 20000', 'settle company_lookup none']);
  });

  it("logs an answer it can't read and tells the agent the lookup can't be reached", async () => {
    const problems: string[] = [];
    const { service } = backend(() => ({ nonsense: true }));
    const { spend, log } = spending();
    await expect(toolset(service, spend, { problems }).call('company_lookup', { company: 'acme.example' })).rejects.toMatchObject({ code: 'unavailable' });
    expect(problems[0]).toContain("company_lookup answer couldn't be read");
    expect(log).toEqual(['hold company_lookup 20000', 'settle company_lookup none']);
  });

  it('gives a crawl that reads pages, a deep answer and the slow lookups longer', () => {
    for (const id of ['site_audit', 'page_check', 'rank_check', 'ai_answer', 'local_rankings', 'creator_search', 'brand_mentions', 'phone_find', 'local_leads', 'hiring_companies'])
      expect(timeoutFor(lookupById(id)!, {}), id).toBe(LOOKUP_LONG_TIMEOUT_MS);
    expect(timeoutFor(lookupById('web_answer')!, { depth: 'deep' })).toBe(LOOKUP_LONG_TIMEOUT_MS);
    expect(timeoutFor(lookupById('post_engagers')!, {})).toBe(LOOKUP_TIMEOUT_MS);
    expect(timeoutFor(lookupById('recent_funding')!, {})).toBe(LOOKUP_TIMEOUT_MS);
    expect(timeoutFor(lookupById('web_answer')!, { depth: 'fast' })).toBe(LOOKUP_TIMEOUT_MS);
    expect(timeoutFor(lookupById('site_crawl')!, { mode: 'map' })).toBe(LOOKUP_TIMEOUT_MS);
  });
});
