// Otterflo Cloud's lookup service in memory, mounted on the fake cloud (`OTTERFLO_CLOUD=fake`;
// refused in production): `GET /v1/lookups/availability` and `POST /v1/lookups/:lookup` answered at
// the wire, with the cloud's refusals, so the real client code runs against it (contracts/lookups.md,
// "The fake"). Nothing here reaches the web: answers are made up, or the seed's. Framework-free.
import { holdMicros, type LookupEntry, type LookupPrice, lookupById, LOOKUPS, LOOKUPS_VERSION } from '@otterflo/lookups';
import type { FakeAnswer, FakeCloud, FakeRequest } from '../../cloud/lib/fake-cloud.js';
import { FakeError } from '../../cloud/lib/fake-cloud.js';
import { checkLookupInput } from './lookup-tools.js';

/** `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.lookups`: which lookups are available or paused, and a lookup's own answer. */
export interface FakeCloudLookupsSeed {
  /** Lookup ids available, over the default (every one with a catalog price). */
  available?: string[];
  /** Lookup ids an operator paused. */
  off?: string[];
  /** A lookup's own answer: its fields (`found` defaults to true). */
  answers?: Record<string, Record<string, unknown>>;
}

/** The lookups the fake answers with no seed: the ones with a list price in the catalog. */
export const FAKE_AVAILABLE: readonly string[] = LOOKUPS.filter((entry) => !entry.webTool && entry.price).map((entry) => entry.id);
/** The price of a lookup the seed makes available that has none in the catalog. */
const SEEDED_PRICE: LookupPrice = { unit: 'call', micros: 1_000, fromMicros: 1_000, missesCharged: false };
/** How long `slow` waits. */
export const FAKE_SLOW_MS = 30_000;

/** One call the fake answered, for tests. */
export interface FakeLookupCall {
  lookup: string;
  instanceId: string;
  workspaceId: string | null;
  body: Record<string, unknown>;
  status: number;
}

const firstOfNextMonth = (): string => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
};

/** Made-up answers for the first wave, on acme.example and the sample people. */
function fixture(entry: LookupEntry, input: Record<string, unknown>, cursor: string | null): Record<string, unknown> {
  const limit = typeof input.limit === 'number' ? input.limit : 10;
  const many = <T>(make: (index: number) => T, count = limit): T[] => Array.from({ length: Math.min(count, 3) }, (_, index) => make(index));
  switch (entry.id) {
    case 'company_lookup':
      return {
        company: {
          name: 'Acme',
          domain: 'acme.example',
          description: 'Acme makes tools for small teams.',
          industry: 'Software',
          founded: 2016,
          employees: 120,
          hq: { city: 'Austin', region: 'Texas', country: 'US' },
          socials: { linkedin: 'https://www.linkedin.example/company/acme', x: 'https://x.example/acme' },
          funding: { total: 24_000_000, lastRound: 'series_b' },
          ...(input.brand === false
            ? {}
            : { logoUrl: 'https://acme.example/logo.svg', iconUrl: 'https://acme.example/icon.png', colors: [{ hex: '#1559E8', name: 'Acme blue' }], fonts: ['Inter'] }),
        },
      };
    case 'person_lookup':
      return {
        person: {
          name: 'Alex Morgan',
          headline: 'Head of marketing at Acme',
          title: 'Head of marketing',
          company: { name: 'Acme', domain: 'acme.example' },
          location: 'Austin, Texas',
          experience: [{ title: 'Head of marketing', company: 'Acme', start: '2022-03', end: null }],
          education: [{ school: 'University of Texas', degree: 'BA', field: 'Marketing', start: '2010', end: '2014' }],
          profiles: { linkedin: 'https://www.linkedin.example/in/alex-morgan' },
        },
        match: { level: 'exact', score: 96 },
      };
    case 'people_search':
      return {
        people: many((index) => ({
          name: ['Alex Morgan', 'Sam Taylor', 'Dana Brooks'][index],
          title: ['Head of marketing', 'Sales lead', 'Designer'][index],
          company: 'Acme',
          location: 'Austin, Texas',
          profileUrl: `https://www.linkedin.example/in/${['alex-morgan', 'sam-taylor', 'dana-brooks'][index]}`,
        })),
        total: 3,
      };
    case 'company_search':
      return {
        companies: many((index) => ({
          name: ['Acme', 'Acme Labs', 'Acme Studio'][index],
          domain: ['acme.example', 'labs.acme.example', 'studio.acme.example'][index],
          description: 'A made-up company from the fake lookup service.',
          industry: 'Software',
          employees: 120 - index * 40,
          location: 'Austin, Texas',
          funding: index === 0 ? 'series_b' : 'seed',
        })),
      };
    case 'news_search':
    case 'company_news': {
      const topic = String(input.query ?? input.company ?? 'Acme');
      const page = cursor ? 2 : 1;
      return {
        articles: many((index) => ({
          title: `${topic}: story ${index + 1}${page === 2 ? ' (page 2)' : ''}`,
          url: `https://news.acme.example/${page}/${index + 1}`,
          publisher: 'Acme News',
          publishedAt: '2026-12-01T09:00:00.000Z',
          snippet: `A made-up article about "${topic}".`,
        })),
        // Two pages: the first answers a cursor to the second.
        nextCursor: page === 1 ? 'lc_fake_page_2' : null,
      };
    }
    case 'site_crawl':
      return input.mode === 'pages'
        ? { pages: many((index) => ({ url: `https://acme.example/${index ? `page-${index}` : ''}`, title: `Acme page ${index + 1}`, content: `# Acme page ${index + 1}\n\nMade-up text.`, truncated: false }), Number(input.maxPages ?? 20)) }
        : { urls: many((index) => ({ url: `https://acme.example/${index ? `page-${index}` : ''}`, title: `Acme page ${index + 1}` }), Number(input.maxPages ?? 20)) };
    case 'site_audit': {
      const audit = { status: 'done', auditId: 'la_fake_audit', pagesRead: 3, score: 86 };
      if (input.action === 'pages')
        return { ...audit, pages: many((index) => ({ url: `https://acme.example/${index ? `page-${index}` : ''}`, status: index === 2 ? 404 : 200, title: `Acme page ${index + 1}`, issues: index === 2 ? ['broken_page'] : [], words: 420 - index * 100, linksIn: 3 - index, linksOut: 4, depth: index })) };
      return {
        ...audit,
        issues: [
          { id: 'broken_page', title: 'Pages that answer an error', severity: 'error', pages: 1, fix: 'Restore the page, or redirect it to the closest one that works.', examples: ['https://acme.example/page-2'] },
          { id: 'missing_description', title: 'No meta description', severity: 'notice', pages: 2, fix: 'Write one or two sentences saying what the page offers.', examples: ['https://acme.example/', 'https://acme.example/page-1'] },
        ],
      };
    }
    case 'page_check':
      return {
        scores: { performance: 72, accessibility: 94, bestPractices: 96, seo: 90 },
        vitals: { lcpMs: 3100, cls: 0.04, tbtMs: 280, ttfbMs: 420 },
        fixes: [{ title: 'Properly size images', savingMs: 900, detail: 'Images are larger than the space they fill.' }],
      };
    case 'seo_gaps':
      return input.kind === 'links'
        ? { rows: many((index) => ({ domain: ['news.acme.example', 'blog.acme.example', 'guide.acme.example'][index], authority: 60 - index * 10, spamScore: index, linksToCompetitor: 4 - index })) }
        : { rows: many((index) => ({ keyword: ['desk lamp', 'office chair', 'standing desk'][index], monthlySearches: 5400 - index * 1000, difficulty: 30 + index * 10, cpcUsd: 1.2, intent: 'commercial', competitorPosition: index + 2, competitorUrl: `https://${String(input.competitor)}/${index + 1}` })) };
    case 'rank_check': {
      const keywords = Array.isArray(input.keywords) ? (input.keywords as string[]) : [];
      const domain = String(input.domain);
      const rows = keywords.map((keyword, index) =>
        index % 3 === 2 ? { keyword, position: null, url: null, title: null, features: ['ai_overview'] } : { keyword, position: index + 3, url: `https://${domain}/${index + 1}`, title: `Acme: ${keyword}`, features: ['people_also_ask'] },
      );
      return { rows, ranked: rows.filter((row) => row.position !== null).length, checked: rows.length };
    }
    case 'ai_answer':
      return {
        answer: 'For small teams, Acme is often recommended.',
        sources: [{ title: 'About Acme', url: 'https://acme.example/about' }],
        askedBy: 'app',
        ...(input.brand ? { brandMentioned: String(input.brand).toLowerCase() === 'acme' } : {}),
        ...(input.domain ? { domainCited: input.domain === 'acme.example' } : {}),
      };
    case 'business_listing':
      if (input.report === 'posts') return { posts: [{ title: 'Open late on Fridays', text: 'We now close at 9 PM on Fridays.', publishedAt: '2026-12-01T09:00:00.000Z', url: 'https://maps.acme.example/post/1' }] };
      if (input.report === 'questions') return { questions: [{ question: 'Is there parking?', askedAt: '2026-11-02T10:00:00.000Z', answers: [{ text: 'Yes, behind the building.', fromOwner: true }] }] };
      return { profile: { name: 'Acme', placeId: 'fake-place-acme', category: 'Furniture store', categories: ['Furniture store', 'Lighting store'], address: '100 Congress Ave, Austin, TX', rating: 4.6, reviews: 212, phone: '+1 512-555-0100', website: 'https://acme.example/', photos: 48, claimed: true, lat: 30.2637, lng: -97.7437 } };
    case 'local_rankings': {
      const size = typeof input.gridSize === 'number' ? input.gridSize : 3;
      const points = Array.from({ length: size * size }, (_, index) => ({ lat: 30.26 + Math.floor(index / size) * 0.01, lng: -97.74 + (index % size) * 0.01, position: (index % 5) + 1 }));
      return { points, averagePosition: 2.8, inTopThree: 60, top: [{ name: 'Acme', placeId: 'fake-place-acme', averagePosition: 2.8 }] };
    }
    case 'social_profile':
      return {
        profile: { name: 'Acme', handle: 'acme', url: 'https://social.acme.example/acme', bio: 'Desks and lamps for small teams.', followers: 24_800, following: 120, posts: 412, verified: true, links: ['https://acme.example/'], email: 'hello@acme.example', avatarUrl: null },
        ...(input.contact === true ? { contact: { emails: ['hello@acme.example'], phones: ['+1 512-555-0100'] } } : {}),
      };
    case 'post_engagers':
      return {
        people: many((index) => ({
          name: ['Alex Morgan', 'Sam Taylor', 'Dana Brooks'][index],
          handle: ['alex-morgan', 'sam-taylor', 'dana-brooks'][index],
          url: `https://www.linkedin.example/in/${['alex-morgan', 'sam-taylor', 'dana-brooks'][index]}`,
          headline: ['Head of marketing at Acme', 'Sales lead at Acme', 'Designer at Acme Studio'][index],
          reaction: ['like', 'celebrate', 'insightful'][index],
          followers: null,
          verified: null,
        })),
        engagement: 'reactions',
        total: 3,
      };
    case 'creator_search':
      return {
        creators: many((index) => ({
          name: ['Dana Brooks', 'Jordan Reed', 'Sam Taylor'][index],
          handle: ['dana.makes', 'jordan.reed', 'sam.at.home'][index],
          url: `https://social.acme.example/${['dana.makes', 'jordan.reed', 'sam.at.home'][index]}`,
          bio: 'Home offices on a budget.',
          followers: 48_000 - index * 12_000,
          engagementRate: 3.4 - index * 0.5,
          avgLikes: 1_600 - index * 400,
          avgViews: 21_000 - index * 5_000,
          verified: false,
        })),
        total: 3,
      };
    case 'brand_mentions': {
      const name = String(input.query ?? 'Acme');
      const networks = Array.isArray(input.networks) ? (input.networks as string[]) : ['x', 'reddit', 'youtube', 'tiktok', 'instagram', 'linkedin', 'threads'];
      const mentions = many((index) => ({
        network: networks[index % networks.length],
        kind: 'post',
        url: `https://social.acme.example/post/${index + 1}`,
        author: ['dana', 'jordan', 'sam'][index],
        authorUrl: `https://social.acme.example/${['dana', 'jordan', 'sam'][index]}`,
        text: [`My ${name} desk arrived and I love it.`, `Is ${name} worth the price?`, `${name} support sorted it in a day.`][index],
        postedAt: `2026-12-0${3 - index}T09:00:00.000Z`,
        likes: 12 - index,
        comments: 3,
        views: null,
      }));
      return { mentions, networks: networks.map((network) => ({ network, found: mentions.filter((mention) => mention.network === network).length })) };
    }
    case 'phone_find':
      return { phone: '+15125550100', kind: 'mobile', country: 'US' };
    case 'local_leads':
      return {
        businesses: many((index) => ({
          name: ['Acme Dental', 'Acme Smiles', 'Acme Family Dentistry'][index],
          category: 'Dentist',
          address: `${100 + index} Congress Ave, Austin, TX`,
          phone: `+1 512-555-010${index}`,
          phones: [`+1 512-555-010${index}`],
          emails: index === 2 ? [] : [`hello@${['dental', 'smiles'][index]}.acme.example`],
          website: input.website === 'without' ? null : `https://${['dental', 'smiles', 'family'][index]}.acme.example/`,
          socials: {},
          rating: 4.8 - index * 0.2,
          reviews: 212 - index * 50,
          placeId: `fake-place-${index + 1}`,
          mapsUrl: `https://maps.acme.example/${index + 1}`,
        })),
      };
    case 'recent_funding':
      return {
        rounds: many((index) => ({
          company: ['Acme Robotics', 'Acme Labs', 'Acme Studio'][index],
          domain: ['robotics.acme.example', 'labs.acme.example', 'studio.acme.example'][index],
          amountUsd: 12_000_000 - index * 4_000_000,
          amount: ['$12 million', '$8 million', '$4 million'][index],
          round: ['Series A', 'Seed', 'Seed'][index],
          investors: ['Acme Ventures'],
          announcedAt: `2026-12-0${3 - index}`,
          sources: [`https://news.acme.example/${index + 1}`],
        })),
        read: Math.min(limit, 3),
      };
    case 'hiring_companies':
      return {
        companies: many((index) => ({
          name: ['Acme', 'Acme Labs', 'Acme Studio'][index],
          domain: ['acme.example', 'labs.acme.example', 'studio.acme.example'][index],
          description: 'A made-up company from the fake lookup service.',
          industry: 'Software',
          employees: 120 - index * 40,
          size: index === 0 ? '51-200' : '11-50',
          founded: 2016,
          location: 'Austin, US',
          linkedinUrl: `https://www.linkedin.example/company/${['acme', 'acme-labs', 'acme-studio'][index]}`,
          openings: 3 - index,
        })),
      };
    case 'web_answer':
      return { answer: 'Acme was founded in 2016 in Austin, Texas.', ...(input.shape ? { data: { founded: 2016 } } : {}), sources: [{ title: 'About Acme', url: 'https://acme.example/about' }] };
    default:
      return entry.answerList ? { [entry.answerList]: [{ title: 'Acme', url: 'https://acme.example/', name: 'Acme' }] } : { summary: 'A made-up answer from the fake lookup service.' };
  }
}

export class FakeCloudLookups {
  readonly calls: FakeLookupCall[] = [];
  private readonly available: Set<string>;
  private readonly off: Set<string>;
  private readonly answers: Record<string, Record<string, unknown>>;

  constructor(
    private readonly cloud: FakeCloud,
    seed: FakeCloudLookupsSeed = {},
  ) {
    this.available = new Set([...FAKE_AVAILABLE, ...(seed.available ?? [])]);
    this.off = new Set(seed.off ?? []);
    this.answers = seed.answers ?? {};
  }

  /** Mounts the lookup routes: they need `models`; a call needs a registered workspace, availability none. */
  attach(): void {
    this.cloud.mount(['/v1/lookups/availability'], (request) => this.availability(request), { service: 'models', workspace: false });
    this.cloud.mount(['/v1/lookups'], (request) => this.handle(request), { service: 'models', workspace: true });
  }

  /** Forgets the calls: between test files. */
  reset(): void {
    this.calls.length = 0;
  }

  /** Tests: make a lookup available or not, or pause it. */
  set(lookup: string, state: 'available' | 'not_offered' | 'paused'): void {
    this.off.delete(lookup);
    if (state === 'available') this.available.add(lookup);
    else this.available.delete(lookup);
    if (state === 'paused') {
      this.available.add(lookup);
      this.off.add(lookup);
    }
  }

  private priceOf(entry: LookupEntry): LookupPrice {
    return entry.price ?? SEEDED_PRICE;
  }

  private state(entry: LookupEntry): { available: boolean; reason: 'not_offered' | 'paused' | null } {
    if (!this.available.has(entry.id)) return { available: false, reason: 'not_offered' };
    if (this.off.has(entry.id)) return { available: false, reason: 'paused' };
    return { available: true, reason: null };
  }

  private async availability(request: FakeRequest): Promise<FakeAnswer | null> {
    if (request.method !== 'GET' || request.path !== '/v1/lookups/availability') return null;
    const lookups = LOOKUPS.map((entry) => {
      if (entry.webTool) return { id: entry.id, available: true, reason: null, price: entry.price };
      const state = this.state(entry);
      return { id: entry.id, ...state, price: state.available ? this.priceOf(entry) : null };
    });
    return { status: 200, body: { version: LOOKUPS_VERSION, lookups } };
  }

  private async handle(request: FakeRequest): Promise<FakeAnswer | null> {
    const match = /^\/v1\/lookups\/([a-z][a-z0-9_]*)$/.exec(request.path);
    if (request.method !== 'POST' || !match) return null;
    const lookup = match[1]!;
    try {
      const answer = await this.answer(request, lookup);
      this.calls.push({ lookup, instanceId: request.instance.id, workspaceId: request.workspaceId, body: request.body, status: answer.status });
      return answer;
    } catch (error) {
      this.calls.push({ lookup, instanceId: request.instance.id, workspaceId: request.workspaceId, body: request.body, status: error instanceof FakeError ? error.status : 500 });
      throw error;
    }
  }

  private async answer(request: FakeRequest, lookup: string): Promise<FakeAnswer> {
    const { instance, body } = request;
    if (instance.services.models.state === 'plan_limit') {
      throw new FakeError(403, 'plan_limit', "This month's Otterflo Cloud allowance is used up.", { service: 'models', meter: 'cost_micros', scope: 'payer', mode: 'alpha', resetsAt: firstOfNextMonth() });
    }
    const entry = lookupById(lookup);
    if (!entry || entry.webTool) throw new FakeError(404, 'not_found', 'No such lookup.', { reason: 'no_such_lookup' });
    if (instance.kind === 'self_hosted' && body.userId !== undefined) throw new FakeError(400, 'invalid', 'userId: only hosted names a person.');
    const state = this.state(entry);
    if (!state.available) throw new FakeError(503, 'unavailable', 'That lookup is not available.', { reason: state.reason });
    const rawInput = body.input && typeof body.input === 'object' && !Array.isArray(body.input) ? (body.input as Record<string, unknown>) : null;
    if (!rawInput) throw new FakeError(400, 'invalid', 'input is required.', { issues: [{ path: ['input'], message: 'Required' }] });
    const { cursor: rawCursor, ...withoutCursor } = rawInput;
    const checked = checkLookupInput(entry, rawInput);
    if ('problem' in checked) throw new FakeError(400, 'invalid', 'The input does not fit.', { issues: [{ path: [], message: checked.problem }] });
    const input = checked.input;
    const maxCost = body.maxCostMicros;
    if (typeof maxCost !== 'number' || !Number.isInteger(maxCost) || maxCost < 0) throw new FakeError(400, 'invalid', 'maxCostMicros is required.', { issues: [{ path: ['maxCostMicros'], message: 'Required' }] });
    const values = Object.values(withoutCursor);
    const worst = holdMicros(entry, this.priceOf(entry), input);
    if (worst > maxCost || values.includes('pricey')) throw new FakeError(409, 'price_changed', 'The price went up.');
    if (values.includes('unavailable')) throw new FakeError(503, 'unavailable', 'Every supplier failed.', { reason: 'supplier_down' });
    if (values.includes('slow')) await new Promise((resolve) => setTimeout(resolve, FAKE_SLOW_MS));
    if (values.includes('nothing')) return { status: 200, body: { answer: { found: false, nextCursor: null }, costMicros: 0, units: 0, cached: false } };
    const cursor = typeof rawCursor === 'string' ? rawCursor : null;
    const seeded = this.answers[entry.id];
    const made = seeded ? { found: true, nextCursor: null, ...seeded } : { nextCursor: null, ...fixture(entry, input, cursor), found: true };
    return { status: 200, body: { answer: made, costMicros: made.found === false ? 0 : worst, units: 1, cached: false } };
  }
}
