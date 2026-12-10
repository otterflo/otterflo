import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { Resolve } from '../../../model-providers/lib/private-endpoints.js';
import type { WebBackend } from '../web-client.js';
import { createWebToolset, type WebSpend } from '../web-toolset.js';
import { FETCH_MAX_CHARS, type FetchBody, type SearchBody, WebServiceError } from '../web-wire.js';

const resolve: Resolve = async (host) => {
  if (host === 'private.acme.example') return ['10.0.0.7'];
  if (host.endsWith('.example')) return ['203.0.113.7'];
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
  createWebToolset({ backend: service, workspaceId: 'ws-1', userId: 'user-1', hosted, prices: { searchCents: 1, fetchCents: 0.5 }, spend, resolve });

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
    expect(log).toEqual(['hold web_search 1', 'settle web_search 1']);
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
    expect(log).toEqual(['hold web_search 1', 'settle web_search 0']);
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
    const toolset = createWebToolset({ backend: service, workspaceId: 'ws-1', userId: 'user-1', hosted: false, prices: { searchCents: 1, fetchCents: 0.5 }, spend, resolve, signal: hangUp.signal });
    await expect(toolset.search({ query: 'acme' })).rejects.toMatchObject({ message: 'The call stopped: the agent hung up.', code: 'canceled' });
    expect(log).toEqual(['hold web_search 1', 'settle web_search 0']);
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
    expect(log).toEqual(['hold web_fetch 0.5', 'settle web_fetch 0.5']);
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
    expect(log).toEqual(['hold web_fetch 0.5', 'settle web_fetch 0']);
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
});
