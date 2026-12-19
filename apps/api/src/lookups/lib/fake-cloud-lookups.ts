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
  /** Lookup ids available, over the default (the first wave's). */
  available?: string[];
  /** Lookup ids an operator paused. */
  off?: string[];
  /** A lookup's own answer: its fields (`found` defaults to true). */
  answers?: Record<string, Record<string, unknown>>;
}

/** The lookups the fake answers with no seed: the ones with a list price in the catalog (the first wave). */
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
