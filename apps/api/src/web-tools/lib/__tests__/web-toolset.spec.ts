import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { Resolve } from '../../../model-providers/lib/private-endpoints.js';
import type { WebBackend } from '../web-client.js';
import { createWebToolset, type WebSpend } from '../web-toolset.js';
import { FETCH_MAX_CHARS, type FetchBody, type SearchBody, WebServiceError } from '../web-wire.js';

const resolve: Resolve = async (host) => {
  if (host === 'private.acme.example') return ['10.0.0.7'];
  if (host.endsWith('.example')) return ['93.184.215.14'];
  throw new Error(`ENOTFOUND ${host}`);
};

/** A web service that answers what a test says, and records what it was sent. */
function backend(answer: { search?: () => unknown; fetch?: (body: FetchBody) => unknown } = {}) {
  const sent: Array<{ tool: string; body: SearchBody | FetchBody; workspaceId: string }> = [];
  const service: WebBackend = {
    kind: 'cloud',
    search: async (body, context) => {
      sent.push({ tool: 'search', body, workspaceId: context.workspaceId });
      return answer.search ? answer.search() : { results: [{ title: 'Acme', url: 'https://acme.example/', snippet: 'Hello' }], cached: false };
    },
    fetch: async (body, context) => {
      sent.push({ tool: 'fetch', body, workspaceId: context.workspaceId });
      return answer.fetch ? answer.fetch(body) : { url: body.url, finalUrl: body.url, redirects: [], title: 'Acme', format: body.format, content: '# Acme', truncated: false };
    },
  };
  return { service, sent };
}

/** Budgets that record holds and settles, and refuse when told. */
function budgets(refuse = false) {
  const log: string[] = [];
  const spend: WebSpend = {
    hold: async (tool, cents) => {
      if (refuse) throw new AppError('budget_spent', "Alex Morgan's budget for December is used up.", 403);
      log.push(`hold ${tool} ${cents}`);
      return { settle: async (answered) => void log.push(`settle ${tool} ${answered ? cents : 0}`) };
    },
  };
  return { spend, log };
}

const options = (service: WebBackend, spend: WebSpend, hosted = false) =>
  createWebToolset({ backend: service, workspaceId: 'ws-1', userId: 'user-1', hosted, prices: { searchCents: 0.2, fetchCents: 0.2 }, spend, resolve });

describe('web_search', () => {
  it('searches through the web service, holds the price first and charges it for an answer', async () => {
    const { service, sent } = backend();
    const { spend, log } = budgets();
    expect(await options(service, spend).search({ query: '  acme spring launch ', limit: 50 })).toEqual({
      query: 'acme spring launch',
      results: [{ title: 'Acme', url: 'https://acme.example/', snippet: 'Hello' }],
    });
    // The limit is kept to 20; a self-hosted server never names its person.
    expect(sent).toEqual([{ tool: 'search', body: { query: 'acme spring launch', limit: 20 }, workspaceId: 'ws-1' }]);
    // Priced per 10 results: 20 is two blocks.
    expect(log).toEqual(['hold web_search 0.4', 'settle web_search 0.4']);
  });

  it('prices a search per 10 results, from its limit', async () => {
    const charges = async (limit?: number) => {
      const { spend, log } = budgets();
      await options(backend().service, spend).search({ query: 'acme', ...(limit === undefined ? {} : { limit }) });
      return log;
    };
    expect(await charges()).toEqual(['hold web_search 0.2', 'settle web_search 0.2']);
    expect(await charges(1)).toEqual(['hold web_search 0.2', 'settle web_search 0.2']);
    expect(await charges(10)).toEqual(['hold web_search 0.2', 'settle web_search 0.2']);
    expect(await charges(11)).toEqual(['hold web_search 0.4', 'settle web_search 0.4']);
    expect(await charges(20)).toEqual(['hold web_search 0.4', 'settle web_search 0.4']);
  });

  it('names the person only on hosted Otterflo, and defaults to 10 results', async () => {
    const { service, sent } = backend();
    await options(service, budgets().spend, true).search({ query: 'acme' });
    expect(sent[0]!.body).toEqual({ query: 'acme', limit: 10, userId: 'user-1' });
  });

  it("charges nothing for a refusal, and words it for the agent with the wire's code", async () => {
    const { service } = backend({ search: () => Promise.reject(new WebServiceError(503, 'unavailable', 'down')) });
    const { spend, log } = budgets();
    const error = await options(service, spend).search({ query: 'acme' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ToolError);
    expect(error).toMatchObject({ message: 'The web service can’t be reached right now. Try again in a few minutes.', code: 'unavailable' });
    expect(log).toEqual(['hold web_search 0.2', 'settle web_search 0']);
  });

  it("says the plan's words when the allowance is used up", async () => {
    const { service } = backend({ search: () => Promise.reject(new WebServiceError(403, 'plan_limit', 'x', { scope: 'payer', mode: 'alpha', resetsAt: '2027-01-01T00:00:00.000Z' })) });
    await expect(options(service, budgets().spend, true).search({ query: 'acme' })).rejects.toThrow("This workspace has used this month's included AI, web searches included. It resets on Jan 1.");
  });

  it('stops quietly when the agent hangs up, charging nothing', async () => {
    const hangUp = new AbortController();
    const service: WebBackend = {
      kind: 'cloud',
      search: async () => {
        hangUp.abort();
        throw new DOMException('This operation was aborted', 'AbortError');
      },
      fetch: async () => ({}),
    };
    const { spend, log } = budgets();
    const toolset = createWebToolset({ backend: service, workspaceId: 'ws-1', userId: 'user-1', hosted: false, prices: { searchCents: 0.2, fetchCents: 0.2 }, spend, resolve, signal: hangUp.signal });
    await expect(toolset.search({ query: 'acme' })).rejects.toMatchObject({ message: 'The call stopped: the agent hung up.', code: 'canceled' });
    expect(log).toEqual(['hold web_search 0.2', 'settle web_search 0']);
  });

  it("stops before the call when a budget has no room, with the budget's own words", async () => {
    const { service, sent } = backend();
    await expect(options(service, budgets(true).spend).search({ query: 'acme' })).rejects.toThrow("Alex Morgan's budget for December is used up.");
    expect(sent).toEqual([]);
  });
});

describe('web_fetch', () => {
  it('reads a public page as markdown and charges its price', async () => {
    const { service, sent } = backend();
    const { spend, log } = budgets();
    expect(await options(service, spend).fetch({ url: 'https://acme.example/pricing' })).toMatchObject({ url: 'https://acme.example/pricing', finalUrl: 'https://acme.example/pricing', title: 'Acme', format: 'markdown', content: '# Acme', truncated: false });
    expect(sent).toEqual([{ tool: 'fetch', body: { url: 'https://acme.example/pricing', format: 'markdown', maxChars: FETCH_MAX_CHARS }, workspaceId: 'ws-1' }]);
    expect(log).toEqual(['hold web_fetch 0.2', 'settle web_fetch 0.2']);
  });

  it('refuses private, internal and local addresses before anything is held or sent', async () => {
    for (const url of ['http://localhost:80/', 'http://10.0.0.7/admin', 'https://private.acme.example/', 'http://169.254.169.254/latest/meta-data/', 'http://db/', 'https://acme.example:8080/']) {
      const { service, sent } = backend();
      const { spend, log } = budgets();
      const error = await options(service, spend).fetch({ url }).catch((caught: unknown) => caught);
      expect(error, url).toBeInstanceOf(ToolError);
      expect(sent, url).toEqual([]);
      expect(log, url).toEqual([]);
    }
    const error = await options(backend().service, budgets().spend).fetch({ url: 'https://private.acme.example/' }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ message: "private.acme.example is on a private network, so it isn't read.", code: 'private_address' });
  });

  it('drops a page that redirected to a private address, and charges nothing for it', async () => {
    const { service } = backend({ fetch: (body) => ({ url: body.url, finalUrl: 'http://10.0.0.7/admin', redirects: [], title: 'Admin', content: 'secret', truncated: false }) });
    const { spend, log } = budgets();
    const error = await options(service, spend).fetch({ url: 'https://redirect.acme.example/' }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ message: "redirect.acme.example redirected to 10.0.0.7, which is on a private network, so the page isn't read.", code: 'private_address' });
    expect(JSON.stringify(error)).not.toContain('secret');
    expect(log).toEqual(['hold web_fetch 0.2', 'settle web_fetch 0']);
    // A hop on the way counts as much as where it ended up.
    const hop = backend({ fetch: (body) => ({ url: body.url, finalUrl: 'https://acme.example/end', redirects: ['http://localhost/start'], content: 'x' }) });
    await expect(options(hop.service, budgets().spend).fetch({ url: 'https://acme.example/' })).rejects.toThrow('which is an internal address');
  });

  it('cuts a long page and says so, and passes text through as asked', async () => {
    const { service, sent } = backend({ fetch: (body) => ({ url: body.url, finalUrl: body.url, title: null, format: body.format, content: 'x'.repeat(FETCH_MAX_CHARS * 2), truncated: false }) });
    const page = await options(service, budgets().spend).fetch({ url: 'https://acme.example/huge', format: 'text' });
    expect(page.content).toHaveLength(FETCH_MAX_CHARS);
    expect(page).toMatchObject({ truncated: true, format: 'text' });
    expect(sent[0]!.body).toMatchObject({ format: 'text' });
  });

  it('words a page that could not be read', async () => {
    const { service } = backend({ fetch: () => Promise.reject(new WebServiceError(422, 'fetch_failed', 'x', { reason: 'not_found' })) });
    await expect(options(service, budgets().spend).fetch({ url: 'https://acme.example/gone' })).rejects.toThrow("https://acme.example/gone doesn't exist (404).");
  });

  it('sends the address as this server parsed and checked it, never the text as the agent wrote it', async () => {
    const { service, sent } = backend();
    await options(service, budgets().spend).fetch({ url: 'https://acme.example\\@169.254.169.254/x' });
    await options(service, budgets().spend).fetch({ url: ' HTTPS://ACME.example:443/a/../pricing ' });
    expect(sent.map((call) => (call.body as FetchBody).url)).toEqual(['https://acme.example/@169.254.169.254/x', 'https://acme.example/pricing']);
  });

  it("holds a server's own web service to every hop resolving here, and Otterflo Cloud's not", async () => {
    const hop = (kind: 'own' | 'cloud') => {
      const { service } = backend({ fetch: (body) => ({ url: body.url, finalUrl: 'https://nowhere.unknown-name.test/', redirects: [], content: 'x' }) });
      return createWebToolset({ backend: { ...service, kind }, workspaceId: 'ws-1', userId: 'user-1', hosted: false, prices: { searchCents: 0.2, fetchCents: 0.2 }, spend: budgets().spend, resolve });
    };
    await expect(hop('own').fetch({ url: 'https://acme.example/' })).rejects.toThrow("acme.example redirected to nowhere.unknown-name.test, which is an address this server could not look up, so the page isn't read.");
    await expect(hop('cloud').fetch({ url: 'https://acme.example/' })).resolves.toMatchObject({ finalUrl: 'https://nowhere.unknown-name.test/' });
  });

  it("turns a caller away at once after too many refused calls, before any lookup, and doesn't count a page's own trouble", async () => {
    let refused = 0;
    let looked = 0;
    const counting: Resolve = async (host) => {
      looked++;
      return resolve(host);
    };
    const failing = backend({ fetch: (body) => (body.url.includes('gone') ? Promise.reject(new WebServiceError(422, 'fetch_failed', 'x', { reason: 'not_found' })) : { url: body.url, finalUrl: body.url, content: 'x' }) });
    const toolset = createWebToolset({
      backend: failing.service,
      workspaceId: 'ws-1',
      userId: 'user-1',
      hosted: false,
      prices: { searchCents: 0.2, fetchCents: 0.2 },
      spend: budgets().spend,
      resolve: counting,
      refusals: { over: () => refused >= 2, note: () => void refused++ },
    });
    await expect(toolset.fetch({ url: 'https://acme.example/gone' })).rejects.toThrow('(404)');
    expect(refused).toBe(0);
    await expect(toolset.fetch({ url: 'https://private.acme.example/' })).rejects.toThrow('private network');
    await expect(toolset.fetch({ url: 'http://db/' })).rejects.toThrow('internal address');
    expect(refused).toBe(2);
    const lookups = looked;
    const turned = await toolset.fetch({ url: 'https://acme.example/' }).catch((caught: unknown) => caught);
    expect(turned).toMatchObject({ message: "Too many of this agent's web calls were refused. Wait a minute and try again.", code: 'rate_limited' });
    expect(looked).toBe(lookups);
    await expect(toolset.search({ query: 'acme' })).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it('logs a call the service refused as invalid as a bug, without its input', async () => {
    const problems: string[] = [];
    const { service } = backend({ fetch: () => Promise.reject(new WebServiceError(400, 'invalid', 'url: Invalid URL https://acme.example/secret', null, 'req_01')) });
    const toolset = createWebToolset({ backend: service, workspaceId: 'ws-1', userId: 'user-1', hosted: false, prices: { searchCents: 0.2, fetchCents: 0.2 }, spend: budgets().spend, resolve, onProblem: (message) => problems.push(message) });
    await expect(toolset.fetch({ url: 'https://acme.example/secret' })).rejects.toThrow('Something went wrong. Try again.');
    expect(problems).toEqual(['The web service refused a web_fetch call as invalid (request req_01): a bug in the API or the service.']);
    // A search it couldn't run is the query's, not a bug.
    const query = backend({ search: () => Promise.reject(new WebServiceError(400, 'invalid', 'x', { reason: 'query_refused' })) });
    const words = await createWebToolset({ backend: query.service, workspaceId: 'ws-1', userId: 'user-1', hosted: false, prices: { searchCents: 0.2, fetchCents: 0.2 }, spend: budgets().spend, resolve, onProblem: (message) => problems.push(message) })
      .search({ query: 'acme' })
      .catch((caught: unknown) => caught);
    expect(words).toMatchObject({ message: "The web service couldn't run that search. Try other words." });
    expect(problems).toHaveLength(1);
  });

  it("words the service's address refusals by their reason", async () => {
    const refusing = (details: Record<string, unknown>) => backend({ fetch: () => Promise.reject(new WebServiceError(400, 'private_address', 'x', details)) }).service;
    const words = async (details: Record<string, unknown>) =>
      ((await options(refusing(details), budgets().spend).fetch({ url: 'https://acme.example/' }).catch((caught: unknown) => caught)) as Error).message;
    expect(await words({ host: 'acme.example', reason: 'port', redirected: true })).toBe("The page redirected to a port other than 80 or 443, so it isn't read.");
    expect(await words({ host: 'wiki', reason: 'internal_name', redirected: true })).toBe("The page redirected to wiki, an internal address, so it isn't read.");
    expect(await words({ host: '10.0.0.7', reason: 'private_network', redirected: false })).toBe("10.0.0.7 is on a private network, so it isn't read.");
    expect(await words({ host: 'acme.example', reason: 'scheme', redirected: false })).toBe('Only http and https addresses are read.');
    expect(await words({ host: 'acme.example', reason: 'credentials', redirected: false })).toBe('Addresses with a user name or password are not read.');
  });
});
