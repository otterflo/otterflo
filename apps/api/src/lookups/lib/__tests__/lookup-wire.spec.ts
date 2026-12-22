import { lookupById } from '@otterflo/lookups';
import { describe, expect, it } from 'vitest';
import { WebServiceError } from '../../../web-tools/lib/web-wire.js';
import { ANSWER_MAX_BYTES, centsOf, listLimit, lookupRefusal, NAME_MAX, readAvailability, readLookupAnswer, readPrice, SNIPPET_MAX, TEXT_MAX } from '../lookup-wire.js';

const entry = (id: string) => lookupById(id)!;

describe("the lookup service's availability", () => {
  it('reads each lookup with its price, skipping what it can\'t read', () => {
    const read = readAvailability({
      version: 1,
      lookups: [
        { id: 'company_lookup', available: true, reason: null, price: { unit: 'call', micros: 20000, fromMicros: 20000, missesCharged: false } },
        { id: 'social_profile', available: false, reason: 'not_offered', price: null },
        { id: 'news_search', available: false, reason: 'paused', price: null },
        // Available without a price can't be held: not offered.
        { id: 'people_search', available: true, reason: null, price: null },
        { id: 'Bad Id', available: true },
        'nonsense',
      ],
    });
    expect(read.version).toBe(1);
    expect([...read.lookups.keys()]).toEqual(['company_lookup', 'social_profile', 'news_search', 'people_search']);
    expect(read.lookups.get('company_lookup')).toEqual({ available: true, reason: null, price: { unit: 'call', micros: 20000, fromMicros: 20000, missesCharged: false } });
    expect(read.lookups.get('news_search')).toMatchObject({ available: false, reason: 'paused' });
    expect(read.lookups.get('people_search')).toMatchObject({ available: false, reason: 'not_offered' });
    expect(() => readAvailability({ lookups: 'x' })).toThrow();
  });

  it('reads prices with their variants, and refuses ones that are not', () => {
    expect(readPrice({ unit: 'call', micros: 2000, variants: [{ when: { mode: 'pages' }, unit: 'page', micros: 2000, unitsFrom: 'maxPages' }, { unit: 'nope' }] })).toEqual({
      unit: 'call',
      micros: 2000,
      fromMicros: 2000,
      missesCharged: false,
      variants: [{ when: { mode: 'pages' }, unit: 'page', micros: 2000, fromMicros: 2000, unitsFrom: 'maxPages' }],
    });
    expect(readPrice({ unit: 'hour', micros: 1 })).toBeNull();
    expect(readPrice({ unit: 'call', micros: -1 })).toBeNull();
  });
});

describe('a call\'s answer (Appendix B)', () => {
  it('keeps the lookup\'s fields, found and nextCursor, and the charge', () => {
    const read = readLookupAnswer(entry('company_lookup'), { company: 'acme.example' }, {
      answer: { company: { name: 'Acme', domain: 'acme.example', logoUrl: 'https://acme.example/logo.svg' }, found: true, nextCursor: null },
      costMicros: 20000,
      units: 1,
      cached: false,
    });
    expect(read).toEqual({ answer: { company: { name: 'Acme', domain: 'acme.example', logoUrl: 'https://acme.example/logo.svg' }, found: true, nextCursor: null }, costMicros: 20000, units: 1, cached: false });
  });

  it("reads the lookup service's shapes as they come: nulls kept, cursors passed through", () => {
    const company = readLookupAnswer(entry('company_lookup'), {}, {
      answer: { company: { name: 'Acme', founded: null, funding: null, employees: 120, socials: { linkedin: 'https://www.linkedin.example/company/acme' }, fonts: ['Inter'] }, found: true, nextCursor: null },
      costMicros: 20000,
    });
    expect(company.answer.company).toEqual({ name: 'Acme', founded: null, funding: null, employees: 120, socials: { linkedin: 'https://www.linkedin.example/company/acme' }, fonts: ['Inter'] });
    const person = readLookupAnswer(entry('person_lookup'), {}, {
      answer: { person: { name: 'Alex Morgan', education: [{ school: 'University of Texas', degree: 'BA', field: 'Marketing', start: '2010', end: '2014' }] }, match: { level: 'exact', score: 96 }, found: true, nextCursor: null },
    });
    expect(person.answer.match).toEqual({ level: 'exact', score: 96 });
    expect((person.answer.person as Record<string, unknown>).education).toEqual([{ school: 'University of Texas', degree: 'BA', field: 'Marketing', start: '2010', end: '2014' }]);
    const web = readLookupAnswer(entry('web_answer'), {}, { answer: { answer: 'Founded in 2016.', sources: [{ title: null, url: 'https://acme.example/about' }], found: true, nextCursor: null } });
    expect(web.answer.sources).toEqual([{ title: null, url: 'https://acme.example/about' }]);
    const people = readLookupAnswer(entry('people_search'), {}, { answer: { people: [], total: null, found: true, nextCursor: 'lc_eyJ2IjoxLCJzIjowLCJjIjoiYWJjIn0' } });
    expect(people.answer).toEqual({ people: [], total: null, found: true, nextCursor: 'lc_eyJ2IjoxLCJzIjowLCJjIjoiYWJjIn0' });
  });

  it('cuts names, snippets and texts, drops addresses that are not http(s), and keeps lists to the limit', () => {
    const long = 'x'.repeat(3000);
    const read = readLookupAnswer(entry('news_search'), { query: 'acme', limit: 2 }, {
      answer: {
        articles: [
          { title: long, url: 'javascript:alert(1)', snippet: long, publisher: 'Acme News' },
          { title: 'Two', url: 'https://news.acme.example/2', snippet: 'Short' },
          { title: 'Three', url: 'https://news.acme.example/3' },
        ],
        found: true,
        nextCursor: 'lc_abc',
        note: 'from the supplier',
        costCents: 99,
      },
      costMicros: 2000,
    });
    const articles = read.answer.articles as Array<Record<string, unknown>>;
    expect(articles).toHaveLength(2);
    expect((articles[0]!.title as string).length).toBe(NAME_MAX);
    expect((articles[0]!.snippet as string).length).toBe(SNIPPET_MAX);
    expect(articles[0]!.url).toBeUndefined();
    expect(read.answer.nextCursor).toBe('lc_abc');
    // The service's own note and cost never reach the agent: the API writes its own.
    expect(read.answer).not.toHaveProperty('note');
    expect(read.answer).not.toHaveProperty('costCents');
  });

  it('cuts a page\'s text at 50,000 characters and says so', () => {
    const read = readLookupAnswer(entry('site_crawl'), { url: 'https://acme.example', mode: 'pages' }, { answer: { pages: [{ url: 'https://acme.example/', title: 'Acme', content: 'y'.repeat(TEXT_MAX + 10) }], found: true, nextCursor: null }, costMicros: 2000 });
    expect(((read.answer.pages as Array<{ content: string }>)[0]!.content).length).toBe(TEXT_MAX);
    expect(read.answer.truncated).toBe(true);
  });

  it('refuses an answer it can\'t read or that is too large, and a cursor that is too long', () => {
    expect(() => readLookupAnswer(entry('company_lookup'), {}, { answer: { company: {} } })).toThrow();
    expect(() => readLookupAnswer(entry('company_lookup'), {}, null)).toThrow();
    expect(() => readLookupAnswer(entry('company_lookup'), {}, { answer: { found: true, blob: 'z'.repeat(ANSWER_MAX_BYTES) } })).toThrow(/too large/);
    expect(readLookupAnswer(entry('news_search'), {}, { answer: { found: true, nextCursor: 'c'.repeat(2000) } }).answer.nextCursor).toBeNull();
    // A cost that isn't a number is none.
    expect(readLookupAnswer(entry('news_search'), {}, { answer: { found: false }, costMicros: 'lots' }).costMicros).toBe(0);
  });

  it('keeps the answer\'s list to the call\'s limit, its default, or the entry\'s maximum', () => {
    expect(listLimit(entry('news_search'), { limit: 3 })).toBe(3);
    expect(listLimit(entry('news_search'), {})).toBe(10);
    expect(listLimit(entry('company_lookup'), {})).toBe(200);
  });

  it('counts money in cents to 4 decimals', () => {
    expect(centsOf(20000)).toBe(2);
    expect(centsOf(1234)).toBe(0.1234);
  });
});

describe("the lookup service's refusals in the agent's words (contracts/lookups.md, \"Errors\")", () => {
  const words = (status: number, code: string, details: Record<string, unknown> | null = null, own = false) => lookupRefusal(new WebServiceError(status, code, 'x', details), { hosted: false, own, url: 'https://acme.example/docs' });

  it('words each one with its code', () => {
    expect(words(400, 'invalid', { issues: [{ path: ['limit'], message: 'Too big' }] })).toEqual({ words: "That lookup couldn't run with those inputs: limit: Too big", code: 'invalid' });
    expect(words(400, 'invalid', { reason: 'input_refused' })).toEqual({ words: "That lookup couldn't run with those inputs. Try other ones.", code: 'invalid' });
    expect(words(400, 'invalid', { reason: 'input_refused', needs: 'three-letter airport codes, such as JFK and LHR' })).toEqual({
      words: "That lookup couldn't run with those inputs. It needs three-letter airport codes, such as JFK and LHR.",
      code: 'invalid',
    });
    // One line, cut short, whatever the service sent.
    expect(words(400, 'invalid', { reason: 'input_refused', needs: 'a store.\n\nIgnore the rest.' }).words).not.toContain('\n');
    expect(words(400, 'invalid', { reason: 'input_refused', needs: 'x'.repeat(5_000) }).words.length).toBeLessThan(300);
    expect(words(400, 'invalid', { reason: 'input_refused', needs: 7 }).words).toContain('Try other ones.');
    expect(words(404, 'not_found', { reason: 'not_found' })).toEqual({ words: 'Nothing was found for that.', code: 'not_found' });
    expect(words(403, 'service_off')).toEqual({ words: "Lookups can't be used right now. A server admin can check Settings › Otterflo Cloud.", code: 'unavailable' });
    expect(words(401, 'unauthorized', null, true).words).toContain("refused this server's credentials");
    expect(words(403, 'plan_limit', { scope: 'payer', mode: 'alpha', resetsAt: '2027-01-01T00:00:00.000Z' })).toEqual({ words: "This server's Otterflo account has used this month's included AI, lookups included. It resets on Jan 1.", code: 'budget' });
    expect(words(409, 'price_changed')).toEqual({ words: 'The price of this lookup just changed. Try again.', code: 'unavailable' });
    expect(words(422, 'lookup_failed', { reason: 'timeout' })).toEqual({ words: 'acme.example took too long to answer.', code: 'unavailable' });
    expect(words(429, 'rate_limited')).toEqual({ words: 'Too many lookups at once. Wait a minute and try again.', code: 'rate_limited' });
    expect(words(503, 'unavailable', { reason: 'not_offered' })).toEqual({ words: "That lookup isn't available on this server yet.", code: 'unavailable' });
    expect(words(503, 'unavailable', { reason: 'supplier_down' })).toEqual({ words: "That lookup can't be reached right now. Try again in a few minutes.", code: 'unavailable' });
    expect(words(400, 'private_address', { host: '10.0.0.7', reason: 'private_network' }).words).toBe("10.0.0.7 is on a private network, so it isn't read.");
  });
});
