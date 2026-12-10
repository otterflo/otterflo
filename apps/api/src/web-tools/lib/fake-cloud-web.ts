// Otterflo Cloud's web service in memory, mounted on the fake cloud (`OTTERFLO_CLOUD=fake`; refused
// in production): `POST /v1/web/search` and `POST /v1/web/fetch` answered at the wire, with the
// cloud's refusals, so the real client code runs against it (contracts/web-tools.md, "The fake").
// Nothing here reaches the web: results and pages are made up, or the seed's. Framework-free.
import { isIP } from 'node:net';
import { isInternalName } from '@otterflo/net-policy';
import { isPrivateAddress, type Resolve } from '../../model-providers/lib/private-endpoints.js';
import type { FakeAnswer, FakeCloud, FakeRequest } from '../../cloud/lib/fake-cloud.js';
import { FakeError } from '../../cloud/lib/fake-cloud.js';
import { hostOf } from './web-address.js';
import { cutText, QUERY_MAX, SEARCH_LIMIT_DEFAULT, SEARCH_LIMIT_MAX } from './web-wire.js';

/** `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.web`: a query's own results, and pages by their address. */
export interface FakeCloudWebSeed {
  results?: Record<string, Array<{ title: string; url: string; snippet: string }>>;
  pages?: Record<string, { title?: string; markdown: string }>;
}

/** The address the fake's names resolve to: a public one (the example.com network's). Nothing ever connects to it. */
export const FAKE_PUBLIC_ADDRESS = '93.184.215.14';
/** Where `private.acme.example` resolves, and where `redirect.acme.example` sends a fetch. */
export const FAKE_PRIVATE_ADDRESS = '10.0.0.7';
/** How long `huge.acme.example`'s page is. */
export const FAKE_HUGE_CHARS = 120_000;

/**
 * Names resolved as the fake web means them, so the address checks run offline: `*.example` names
 * are public (`private.acme.example` excepted), and anything else is looked up for real.
 */
export function fakeWebResolve(real: Resolve): Resolve {
  return async (host) => {
    const name = host.toLowerCase().replace(/\.+$/, '');
    if (name === 'private.acme.example') return [FAKE_PRIVATE_ADDRESS];
    if (name === 'example' || name.endsWith('.example')) return [FAKE_PUBLIC_ADDRESS];
    return real(host);
  };
}

/** One call the fake answered, for tests. Never shown anywhere else. */
export interface FakeWebCall {
  tool: 'search' | 'fetch';
  instanceId: string;
  workspaceId: string | null;
  body: Record<string, unknown>;
  status: number;
}

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export class FakeCloudWeb {
  readonly calls: FakeWebCall[] = [];
  private readonly results: NonNullable<FakeCloudWebSeed['results']>;
  private readonly pages: NonNullable<FakeCloudWebSeed['pages']>;

  constructor(
    private readonly cloud: FakeCloud,
    seed: FakeCloudWebSeed = {},
  ) {
    this.results = seed.results ?? {};
    this.pages = seed.pages ?? {};
  }

  /** Mounts the web routes on the fake cloud: they need `models`, and a registered workspace. */
  attach(): void {
    this.cloud.mount(['/v1/web'], (request) => this.handle(request), { service: 'models', workspace: true });
  }

  /** Forgets the calls: between test files. */
  reset(): void {
    this.calls.length = 0;
  }

  private async handle(request: FakeRequest): Promise<FakeAnswer | null> {
    if (request.method !== 'POST' || (request.path !== '/v1/web/search' && request.path !== '/v1/web/fetch')) return null;
    const tool = request.path === '/v1/web/search' ? 'search' : 'fetch';
    try {
      const answer = await this.answer(request, tool);
      this.calls.push({ tool, instanceId: request.instance.id, workspaceId: request.workspaceId, body: request.body, status: answer.status });
      return answer;
    } catch (error) {
      this.calls.push({ tool, instanceId: request.instance.id, workspaceId: request.workspaceId, body: request.body, status: error instanceof FakeError ? error.status : 500 });
      throw error;
    }
  }

  private async answer(request: FakeRequest, tool: 'search' | 'fetch'): Promise<FakeAnswer> {
    const { instance, body } = request;
    // As the cloud: the plan's allowance (the same as cloud models') is checked before anything else.
    if (instance.services.models.state === 'plan_limit') {
      throw new FakeError(403, 'plan_limit', "This month's Otterflo Cloud allowance is used up.", {
        service: 'models',
        meter: 'cost_micros',
        scope: 'payer',
        mode: 'alpha',
        resetsAt: firstOfNextMonth(),
      });
    }
    if (instance.kind === 'self_hosted' && body.userId !== undefined) throw new FakeError(400, 'invalid', 'userId: only hosted names a person.');
    return tool === 'search' ? this.search(body) : this.fetch(body);
  }

  private search(body: Record<string, unknown>): FakeAnswer {
    const query = str(body.query)?.trim() ?? '';
    const limit = body.limit === undefined ? SEARCH_LIMIT_DEFAULT : body.limit;
    if (!query || query.length > QUERY_MAX || typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > SEARCH_LIMIT_MAX) {
      throw new FakeError(400, 'invalid', `query (1–${QUERY_MAX} characters) and limit (1–${SEARCH_LIMIT_MAX}) are required.`);
    }
    if (query === 'unavailable') throw new FakeError(503, 'unavailable', 'The web service can’t serve right now.');
    const seeded = this.results[query];
    const slug = query.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'result';
    const results = (seeded ?? Array.from({ length: limit }, (_, index) => ({
      title: `${query}: result ${index + 1}`,
      url: `https://${index % 2 ? 'news' : 'www'}.acme.example/${slug}/${index + 1}`,
      snippet: `A made-up result ${index + 1} for "${query}", from the fake web service.`,
    }))).slice(0, limit);
    return { status: 200, body: { results, cached: false } };
  }

  private fetch(body: Record<string, unknown>): FakeAnswer {
    const raw = str(body.url)?.trim() ?? '';
    const format = body.format === undefined ? 'markdown' : body.format;
    const maxChars = body.maxChars === undefined ? 50_000 : body.maxChars;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new FakeError(400, 'invalid', 'url must be an http or https address.');
    }
    if ((format !== 'markdown' && format !== 'text') || typeof maxChars !== 'number' || !Number.isInteger(maxChars) || maxChars < 1000 || maxChars > 200_000) {
      throw new FakeError(400, 'invalid', 'format (markdown or text) and maxChars (1,000–200,000) are wrong.');
    }
    const host = hostOf(url).toLowerCase();
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || isInternalName(host) || (isIP(host) && isPrivateAddress(host)) || host === 'private.acme.example') {
      throw new FakeError(400, 'private_address', `${host} is on a private network.`, { host, reason: 'private_network', redirected: false });
    }
    const failure = FAILING_HOSTS[host];
    if (failure) throw new FakeError(422, 'fetch_failed', 'The page couldn’t be read.', { reason: failure });
    if (host === 'redirect.acme.example') {
      return page(raw, `http://${FAKE_PRIVATE_ADDRESS}/admin`, 'Admin', '# Admin\n\nSomething private.', format, maxChars);
    }
    if (host === 'huge.acme.example') {
      const line = 'A long line of a page much larger than any agent should read at once. ';
      return page(raw, raw, 'A huge page', `# A huge page\n\n${line.repeat(Math.ceil(FAKE_HUGE_CHARS / line.length)).slice(0, FAKE_HUGE_CHARS)}`, format, maxChars);
    }
    const seeded = this.pages[raw] ?? this.pages[url.toString()];
    if (seeded) return page(raw, raw, seeded.title ?? null, seeded.markdown, format, maxChars);
    const name = host.replace(/^www\./, '');
    return page(raw, raw, `${name}`, `# ${name}\n\nA page the fake web service made up for [${raw}](${raw}).\n\n- It has a list\n- And **some** words`, format, maxChars);
  }
}

/** Hosts that play the ways a page can't be read. */
const FAILING_HOSTS: Record<string, string> = {
  'blocked.acme.example': 'blocked',
  'missing.acme.example': 'not_found',
  'slow.acme.example': 'timeout',
  'big-file.acme.example': 'too_large',
  'video.acme.example': 'unsupported',
  'down.acme.example': 'unreachable',
};

function page(url: string, finalUrl: string, title: string | null, markdown: string, format: unknown, maxChars: number): FakeAnswer {
  const text = format === 'text' ? markdown.replace(/^#+\s*/gm, '').replace(/\*\*/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^- /gm, '') : markdown;
  const { text: content, cut } = cutText(text, maxChars);
  // As the cloud's: its reader reports where it ended up, not the hops on the way.
  return { status: 200, body: { url, finalUrl, redirects: [], title, format, content, truncated: cut, cached: false } };
}

function firstOfNextMonth(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}
