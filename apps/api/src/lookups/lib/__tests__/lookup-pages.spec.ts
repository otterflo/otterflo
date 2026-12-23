import { LOOKUP_CATEGORIES, LOOKUPS, lookupById, lookupCategoryById } from '@otterflo/lookups';
import { describe, expect, it } from 'vitest';
import { answeredLine, categoryCard, categoryCards, categoryPlatforms, type LookupState, lookupList, lookupRow, type NamedSwitch, offLine, type PageInputs, teamRow } from '../lookup-pages.js';

const ALEX = 'a1e00000-0000-4000-8000-000000000001';
const TEAM = '6b1e0000-0000-4000-8000-000000000001';

/** The first wave, the web tools included. */
const FIRST_WAVE = new Set(['web_search', 'web_fetch', 'site_crawl', 'web_answer', 'company_lookup', 'person_lookup', 'people_search', 'company_search', 'news_search', 'company_news']);

/** The first wave available at its catalog prices; the rest not offered (a server whose later suppliers have no key). */
function states(extra: Record<string, LookupState> = {}): Map<string, LookupState> {
  const map = new Map<string, LookupState>();
  for (const entry of LOOKUPS) map.set(entry.id, FIRST_WAVE.has(entry.id) && entry.price ? { available: true, reason: null, price: entry.price } : { available: false, reason: 'not_offered', price: null });
  for (const [id, state] of Object.entries(extra)) map.set(id, state);
  return map;
}

const row = (teamId: string | null, target: string, on: boolean, extra: Partial<NamedSwitch> = {}): NamedSwitch => ({
  teamId,
  target,
  on,
  answeredByAccountId: null,
  setBy: null,
  setByName: null,
  setAt: null,
  ...extra,
});

const inputs = (over: Partial<PageInputs> = {}): PageInputs => ({ switches: [], states: states(), usage: [], ...over });
const category = (id: string) => lookupCategoryById(id)!;

describe("the Lookups page's categories (P9)", () => {
  it('has the 9 categories in order, with their counts, platforms and lowest price', () => {
    const cards = categoryCards(inputs());
    expect(cards.map((card) => card.id)).toEqual(LOOKUP_CATEGORIES.map((c) => c.id));
    const search = cards[0]!;
    expect(search).toMatchObject({ id: 'search_seo', title: 'Search & SEO', lookups: 17, available: 4, lookupsOn: 4, fromMicros: 2_000, status: 'active', on: true, offBy: null, platformsNote: 'and the open web' });
    // Its platforms are the union of its lookups', in catalog order.
    expect(search.platforms.map((p) => p.id)).toEqual(['open_web', 'google', 'google_trends', 'google_images', 'youtube', 'google_maps']);
    // A category with nothing available is Coming soon, with no price.
    expect(cards.find((card) => card.id === 'travel')).toMatchObject({ status: 'coming_soon', available: 0, lookupsOn: 0, fromMicros: null });
  });

  it("shows an off category as Inactive, with who turned it off and when", () => {
    const at = new Date('2026-12-10T15:00:00.000Z');
    const card = categoryCard(category('lead_gen'), inputs({ switches: [row(null, 'category:lead_gen', false, { setBy: ALEX, setByName: 'Alex Morgan', setAt: at })] }));
    expect(card).toMatchObject({ on: false, status: 'off', offBy: { userId: ALEX, name: 'Alex Morgan' }, offAt: at.toISOString(), lookupsOn: 0 });
  });

  it("counts a lookup off on its own out of 'n of m on', and sums the month's usage", () => {
    const card = categoryCard(
      category('news'),
      inputs({
        switches: [row(null, 'lookup:company_news', false)],
        usage: [
          { lookup: 'news_search', teamId: null, calls: 3, spentCents: 0.6 },
          { lookup: 'news_search', teamId: TEAM, calls: 2, spentCents: 0.4 },
          { lookup: 'company_lookup', teamId: null, calls: 9, spentCents: 18 },
        ],
      }),
    );
    expect(card).toMatchObject({ lookups: 2, available: 2, lookupsOn: 1, monthCalls: 5, monthCents: 1, status: 'active' });
  });

  it('lists every lookup flat, with its workspace switch and availability', () => {
    const list = lookupList(inputs({ switches: [row(null, 'category:social', false)] }));
    expect(list).toHaveLength(64);
    expect(list.find((item) => item.id === 'social_search')).toEqual({ id: 'social_search', category: 'social', title: 'Search social posts', summary: 'Posts by keyword or hashtag', on: false, available: false });
    expect(list.find((item) => item.id === 'company_lookup')).toEqual({ id: 'company_lookup', category: 'lead_gen', title: 'Look up a company', summary: "A company's details, logo and brand colors", on: true, available: true });
  });
});

describe("a category's page (P10, P11)", () => {
  it("gives each row its price, platforms and month, and says why it can't be used", () => {
    const company = lookupRow(lookupById('company_lookup')!, inputs({ usage: [{ lookup: 'company_lookup', teamId: null, calls: 4, spentCents: 8 }] }), null);
    expect(company).toMatchObject({ id: 'company_lookup', title: 'Look up a company', summary: "A company's details, logo and brand colors", on: true, available: true, reason: null, monthCalls: 4, monthCents: 8, answeredBy: null });
    expect(company.price).toEqual({ unit: 'call', micros: 20_000, fromMicros: 20_000, missesCharged: false });
    expect(company.platforms.map((p) => p.name)).toEqual(['LinkedIn', 'Google Maps', 'Company websites']);
    const email = lookupRow(lookupById('email_verify')!, inputs(), null);
    // Not offered here: the row still shows the catalog's list price.
    expect(email).toMatchObject({ available: false, reason: 'not_offered', price: lookupById('email_verify')!.price });
    const paused = lookupRow(lookupById('news_search')!, inputs({ states: states({ news_search: { available: false, reason: 'paused', price: null } }) }), null);
    expect(paused).toMatchObject({ available: false, reason: 'paused' });
  });

  it("prefers the lookup service's price to the catalog's", () => {
    const price = { unit: 'call' as const, micros: 18_000, fromMicros: 18_000, missesCharged: false };
    expect(lookupRow(lookupById('company_lookup')!, inputs({ states: states({ company_lookup: { available: true, reason: null, price } }) }), null).price).toEqual(price);
  });

  it('shows what answers a lookup only while it is off', () => {
    const answeredBy = { accountId: 'acc', provider: 'hubspot', providerName: 'HubSpot', name: 'Acme HubSpot', handle: 'acme.example', owner: { kind: 'workspace' as const }, setBy: null };
    expect(lookupRow(lookupById('company_lookup')!, inputs({ switches: [row(null, 'lookup:company_lookup', false)] }), answeredBy).answeredBy).toEqual(answeredBy);
    expect(lookupRow(lookupById('company_lookup')!, inputs(), answeredBy).answeredBy).toBeNull();
  });

  it("gives a team folder its value for the category and its month", () => {
    const team = { id: TEAM, name: 'Marketing' };
    const usage = [
      { lookup: 'news_search', teamId: TEAM, calls: 7, spentCents: 1.4 },
      { lookup: 'company_lookup', teamId: TEAM, calls: 1, spentCents: 2 },
    ];
    expect(teamRow(team, 'news', inputs({ usage }))).toEqual({ teamId: TEAM, name: 'Marketing', on: true, monthCalls: 7, monthCents: 1.4 });
    expect(teamRow(team, 'news', inputs({ switches: [row(TEAM, 'all', false)] })).on).toBe(false);
    expect(teamRow(team, 'news', inputs({ switches: [row(TEAM, 'all', false), row(TEAM, 'category:news', true)] })).on).toBe(true);
  });

  it("lists a category's platforms once each", () => {
    expect(categoryPlatforms('social').map((p) => p.id)).toEqual(['google', 'youtube', 'instagram', 'tiktok', 'x', 'facebook', 'linkedin', 'reddit', 'threads', 'meta']);
  });
});

describe("what agents are told (contracts/lookups.md, \"Which lookups a caller has\")", () => {
  it('names the lookups turned off in one line, and a plugin that answers one instead', () => {
    expect(offLine([])).toBeNull();
    expect(offLine(['Search social posts', 'List followers'])).toBe('Turned off in this workspace: Search social posts, List followers. Say so if you need one.');
    expect(answeredLine({ id: 'social_search', title: 'Search social posts' }, { providerName: 'Hootsuite', name: 'Acme' })).toBe(
      'Search social posts (social_search) is answered by the Hootsuite plugin here (account "Acme"): use find_plugin_apis and run_plugin_api with it instead.',
    );
  });
});
