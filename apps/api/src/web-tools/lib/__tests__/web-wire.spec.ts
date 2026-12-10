import { describe, expect, it } from 'vitest';
import { cutText, FETCH_MAX_CHARS, fetchFailedWords, planLimitWords, readFetchAnswer, readSearchAnswer, refusalWords, WebServiceError } from '../web-wire.js';

describe("reading the web service's answers", () => {
  it('keeps at most `limit` results with an http(s) url, titles and snippets cut to one line', () => {
    const results = readSearchAnswer(
      {
        results: [
          { title: '  Acme spring\nlaunch ', url: 'https://news.acme.example/spring', snippet: 'Three products.' },
          { title: 'Not the web', url: 'javascript:alert(1)', snippet: 'x' },
          { title: 'x'.repeat(400), url: 'https://acme.example/long', snippet: 'y'.repeat(900) },
          { url: 'http://acme.example/untitled' },
          'nonsense',
          { title: 'One too many', url: 'https://acme.example/more', snippet: '' },
        ],
      },
      3,
    );
    expect(results).toHaveLength(3);
    expect(results[0]).toEqual({ title: 'Acme spring launch', url: 'https://news.acme.example/spring', snippet: 'Three products.' });
    expect(results[1]!.title).toHaveLength(300);
    expect(results[1]!.title.endsWith('…')).toBe(true);
    expect(results[1]!.snippet).toHaveLength(500);
    // A result without a title is named by its site.
    expect(results[2]).toEqual({ title: 'acme.example', url: 'http://acme.example/untitled', snippet: '' });
    expect(() => readSearchAnswer({ nope: true }, 3)).toThrow(WebServiceError);
  });

  it('cuts a page at 50,000 characters whatever the service says, and never splits a character', () => {
    const page = readFetchAnswer({ url: 'https://acme.example/', finalUrl: 'https://www.acme.example/', redirects: ['https://acme.example/', 42], title: ' Pricing ', format: 'markdown', content: 'a'.repeat(FETCH_MAX_CHARS + 10), truncated: false }, { url: 'https://acme.example/', format: 'markdown' });
    expect(page).toMatchObject({ url: 'https://acme.example/', finalUrl: 'https://www.acme.example/', redirects: ['https://acme.example/'], title: 'Pricing', format: 'markdown', truncated: true });
    expect(page.content).toHaveLength(FETCH_MAX_CHARS);
    // The service's own cut counts too, and an answer without a final address is where it was asked.
    expect(readFetchAnswer({ content: 'short', truncated: true }, { url: 'https://acme.example/x', format: 'text' })).toMatchObject({ finalUrl: 'https://acme.example/x', truncated: true, format: 'text', title: null });
    expect(cutText(`${'a'.repeat(4)}😀`, 5)).toEqual({ text: 'aaaa', cut: true });
    expect(() => readFetchAnswer({ title: 'no content' }, { url: 'https://acme.example/', format: 'markdown' })).toThrow(WebServiceError);
  });
});

describe("the agent's words for a refusal", () => {
  const search = { tool: 'web_search' as const, hosted: false };
  const fetch = { tool: 'web_fetch' as const, url: 'https://www.acme.example/x', hosted: false };

  it('names the page and why it could not be read', () => {
    expect(fetchFailedWords('blocked', 'https://www.acme.example/x')).toBe('acme.example refused to show the page.');
    expect(fetchFailedWords('not_found', 'https://www.acme.example/x')).toBe("https://www.acme.example/x doesn't exist (404).");
    expect(fetchFailedWords('timeout', 'https://www.acme.example/x')).toBe('acme.example took too long to answer.');
    expect(fetchFailedWords('too_large', 'https://www.acme.example/x')).toBe('The page is too large to read.');
    expect(fetchFailedWords('unsupported', 'https://www.acme.example/x')).toBe("That address isn't a page that can be read: it's another kind of file.");
    expect(fetchFailedWords('unreachable', 'https://www.acme.example/x')).toBe("acme.example couldn't be reached.");
    expect(refusalWords(new WebServiceError(422, 'fetch_failed', 'x', { reason: 'blocked' }), fetch)).toBe('acme.example refused to show the page.');
    expect(refusalWords(new WebServiceError(400, 'private_address', 'x', { host: '10.0.0.7' }), fetch)).toBe("10.0.0.7 is on a private network, so it isn't read.");
  });

  it('says what a person can do about the service itself, never its internals', () => {
    expect(refusalWords(new WebServiceError(429, 'rate_limited', 'x'), search)).toBe('Too many web calls at once. Wait a minute and try again.');
    expect(refusalWords(new WebServiceError(503, 'unavailable', 'x'), search)).toBe('The web service can’t be reached right now. Try again in a few minutes.');
    expect(refusalWords(new WebServiceError(0, 'unreachable', 'x'), search)).toBe('The web service can’t be reached right now. Try again in a few minutes.');
    expect(refusalWords(new WebServiceError(403, 'service_off', 'x'), search)).toBe('The web service can’t be used right now. A server admin can check Settings › Otterflo Cloud.');
    expect(refusalWords(new WebServiceError(400, 'invalid', 'x', { reason: 'query_refused' }), search)).toBe("The web service couldn't run that search. Try other words.");
  });

  it("words a used-up allowance as the plan's", () => {
    const resetsAt = '2027-01-01T00:00:00.000Z';
    expect(planLimitWords({ scope: 'payer', resetsAt, mode: 'alpha' }, false)).toBe("This server's Otterflo account has used this month's included AI, web searches included. It resets on Jan 1.");
    expect(planLimitWords({ scope: 'payer', resetsAt, mode: 'alpha' }, true)).toBe("This workspace has used this month's included AI, web searches included. It resets on Jan 1.");
    expect(planLimitWords({ scope: 'person', resetsAt, mode: 'alpha' }, true)).toBe("You've used this month's included AI, web searches included, across your workspaces. It resets on Jan 1.");
    expect(planLimitWords({ scope: 'deployment', resetsAt: null, mode: 'alpha' }, true)).toContain('midnight UTC');
    expect(planLimitWords({ scope: 'payer', resetsAt, mode: 'billing' }, false)).toContain('A server admin can add AI credit or change the plan on app.otterflo.com.');
    expect(refusalWords(new WebServiceError(403, 'plan_limit', 'x'), { ...search, planLimit: { scope: 'share', resetsAt: null, mode: 'alpha' } })).toContain("share of today's included AI");
  });
});
