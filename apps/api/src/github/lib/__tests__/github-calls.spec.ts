import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import type { GithubActor, PersonActor } from '../github-actor.js';
import {
  callsOf,
  type PersonCredential,
  type PersonCredentials,
  PersonSignInEnded,
  personRefusal,
  ProviderCalls,
  type RawGithubAnswer,
  type RawGithubRequest,
  repoOfPath,
  ssoOf,
} from '../github-calls.js';
import { ProviderError } from '../github-provider.js';

const link = { installationId: '77', workspaceId: 'w1' };
const alex: PersonActor = { kind: 'person', userId: 'u1', name: 'Alex Morgan', login: 'alexmorgan', linkId: 'l1' };
const app: GithubActor = { kind: 'app', userId: 'u1', name: 'Alex Morgan', attribution: 'Alex Morgan via Otterflo', runId: null };

const answer = (status: number, body: unknown = {}, headers: Record<string, string> = {}): RawGithubAnswer => {
  const all = new Headers(headers);
  return { status, headers: { get: (name) => all.get(name) }, text: JSON.stringify(body) };
};

/** A provider whose GitHub answers from a script, and people whose credentials are counted. */
class ScriptedCalls extends ProviderCalls {
  readonly sent: Array<{ as: string; request: RawGithubRequest }> = [];
  constructor(private readonly script: (as: string, request: RawGithubRequest) => RawGithubAnswer | Promise<RawGithubAnswer>) {
    super();
  }
  protected async sendAsApp(_link: typeof link, request: RawGithubRequest) {
    this.sent.push({ as: 'app', request });
    return this.script('app', request);
  }
  protected async sendAsPerson(_link: typeof link, _actor: PersonActor, credential: PersonCredential, request: RawGithubRequest) {
    const as = credential.kind === 'token' ? credential.token : credential.connectionId;
    this.sent.push({ as, request });
    return this.script(as, request);
  }
}

class People implements PersonCredentials {
  token = 'ghu_1';
  refreshes = 0;
  refreshWorks = true;
  endedWith: string[] = [];
  async credential(): Promise<PersonCredential> {
    return { kind: 'token', token: this.token };
  }
  async refused(_actor: PersonActor, used: PersonCredential): Promise<PersonCredential | null> {
    if (used.kind === 'token' && used.token !== this.token) return { kind: 'token', token: this.token };
    this.refreshes += 1;
    if (!this.refreshWorks) {
      this.endedWith.push('refresh_failed');
      return null;
    }
    this.token = `ghu_${this.refreshes + 1}`;
    return { kind: 'token', token: this.token };
  }
  async ended(_actor: PersonActor, reason: string): Promise<void> {
    this.endedWith.push(reason);
  }
}

describe('calls as a person or the App', () => {
  it('sends the App its calls with the path, its query and the repo', async () => {
    const calls = new ScriptedCalls(() => answer(200, { id: 1 }, { etag: 'W/"1"', 'x-ratelimit-remaining': '4999', 'x-ratelimit-reset': '1797566400' }));
    const got = await calls.call<{ id: number }>(link, app, { method: 'GET', path: '/repos/acme/api/pulls/318/reviews', query: { per_page: 100 }, permissions: { pull_requests: 'read' } });
    expect(got).toEqual({ status: 200, body: { id: 1 }, etag: 'W/"1"', link: null, rate: { remaining: 4999, resetAt: new Date(1797566400 * 1000).toISOString() } });
    expect(calls.sent[0]).toMatchObject({ as: 'app', request: { method: 'GET', path: '/repos/acme/api/pulls/318/reviews?per_page=100', repo: 'acme/api' } });
  });

  it('answers 304 when the ETag still holds', async () => {
    const calls = new ScriptedCalls(() => ({ status: 304, headers: { get: () => null }, text: '' }));
    expect((await calls.call(link, app, { method: 'GET', path: '/repos/acme/api/pulls/1', permissions: {}, etag: 'W/"1"' })).status).toBe(304);
    expect(calls.sent[0]!.request.etag).toBe('W/"1"');
  });

  it('never sends an actor of kind none, nor a person-only operation as the App', async () => {
    const calls = new ScriptedCalls(() => answer(200));
    await expect(calls.call(link, { kind: 'none', userId: 'u1' }, { method: 'POST', path: '/repos/acme/api/pulls/1/reviews', permissions: {} })).rejects.toThrow(/never reaches GitHub/);
    await expect(calls.graphql(link, app, 'acme/api', { name: 'MarkFileAsViewed', query: 'mutation {}', permissions: {}, personOnly: true }, {})).rejects.toThrow(/person's own/);
    expect(calls.sent).toEqual([]);
  });

  it("sends a person's call with their credential, and refuses when people's sign-ins aren't set", async () => {
    const calls = new ScriptedCalls(() => answer(201, { id: 9 }));
    const refused = await calls.call(link, alex, { method: 'POST', path: '/repos/acme/api/issues/1/comments', body: { body: 'Hi' }, permissions: {} }).catch((e: unknown) => e);
    expect((refused as ProviderError).problem?.code).toBe('unavailable');
    const people = new People();
    calls.usePeople(people);
    expect((await calls.call(link, alex, { method: 'POST', path: '/repos/acme/api/issues/1/comments', body: { body: 'Hi' }, permissions: {} })).body).toEqual({ id: 9 });
    expect(calls.sent.at(-1)).toMatchObject({ as: 'ghu_1', request: { body: { body: 'Hi' } } });
  });

  it("refreshes once after GitHub's 401, and tries again with the new token", async () => {
    const calls = new ScriptedCalls((as) => (as === 'ghu_1' ? answer(401, { message: 'Bad credentials' }) : answer(200, { ok: true })));
    const people = new People();
    calls.usePeople(people);
    expect((await calls.call(link, alex, { method: 'GET', path: '/user', permissions: {} })).body).toEqual({ ok: true });
    expect(people.refreshes).toBe(1);
    expect(calls.sent.map((s) => s.as)).toEqual(['ghu_1', 'ghu_2']);
  });

  it('marks the link and answers github_reconnect when the refresh is refused or a 401 survives it', async () => {
    const refusedRefresh = new People();
    refusedRefresh.refreshWorks = false;
    const once = new ScriptedCalls(() => answer(401));
    once.usePeople(refusedRefresh);
    const first = await once.call(link, alex, { method: 'GET', path: '/user', permissions: {} }).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(ProviderError);
    expect((first as ProviderError).problem?.code).toBe('github_reconnect');
    expect(refusedRefresh.endedWith).toEqual(['refresh_failed']);

    const people = new People();
    const twice = new ScriptedCalls(() => answer(401));
    twice.usePeople(people);
    const second = await twice.call(link, alex, { method: 'GET', path: '/user', permissions: {} }).catch((e: unknown) => e);
    expect((second as ProviderError).status).toBe(401);
    expect((second as ProviderError).problem?.code).toBe('github_reconnect');
    expect(people.endedWith).toEqual(['revoked']);
    expect(twice.sent).toHaveLength(2);
  });

  it("ends the link when Otterflo Cloud says the person's connection ended", async () => {
    const calls = new ScriptedCalls(() => {
      throw new PersonSignInEnded('expired');
    });
    const people = new People();
    calls.usePeople(people);
    const ended = await calls.call(link, alex, { method: 'GET', path: '/user', permissions: {} }).catch((e: unknown) => e);
    expect((ended as ProviderError).problem?.code).toBe('github_reconnect');
    expect(people.endedWith).toEqual(['expired']);
  });

  it("words GitHub's refusals of a person: no access, single sign-on, rate limit", async () => {
    const sso = 'required; url=https://github.com/orgs/acme/sso?authorization_request=AAA';
    const calls = new ScriptedCalls((_as, request) => {
      if (request.path.includes('/sso/')) return answer(403, { message: 'Resource protected by organization SAML enforcement.' }, { 'x-github-sso': sso });
      if (request.path.includes('/limit/')) return answer(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });
      if (request.path.includes('/hidden/')) return answer(404, { message: 'Not Found' });
      if (request.path.includes('/forbidden/')) return answer(403, { message: 'Must have admin rights' });
      return answer(422, { message: 'Validation Failed' });
    });
    calls.usePeople(new People());
    const problem = async (repo: string) => ((await calls.call(link, alex, { method: 'PUT', path: `/repos/acme/${repo}/pulls/1/merge`, permissions: {} }).catch((e: unknown) => e)) as ProviderError).problem;
    expect(await problem('sso')).toMatchObject({ code: 'github_sso_required', details: { details: { url: 'https://github.com/orgs/acme/sso?authorization_request=AAA', organization: 'acme' } } });
    expect((await problem('sso'))!.message).toBe('acme requires single sign-on. Open GitHub to authorize your session for acme, then try again.');
    expect(await problem('hidden')).toMatchObject({ code: 'github_no_access', details: { details: { login: 'alexmorgan', appAllowed: false } } });
    expect(await problem('forbidden')).toMatchObject({ code: 'github_no_access' });
    expect(await problem('limit')).toMatchObject({ code: 'rate_limited' });
    expect(await problem('valid')).toBeNull();
  });

  it("answers a GraphQL operation's data, and its errors as REST's statuses", async () => {
    const calls = new ScriptedCalls((_as, request) =>
      (request.body as { variables: { ok: boolean } }).variables.ok ? answer(200, { data: { viewer: { login: 'alexmorgan' } } }) : answer(200, { data: null, errors: [{ type: 'FORBIDDEN', message: 'nope' }] }),
    );
    calls.usePeople(new People());
    const op = { name: 'Viewer', query: 'query { viewer { login } }', permissions: {}, personOnly: true };
    expect(await calls.graphql(link, alex, 'acme/api', op, { ok: true })).toEqual({ viewer: { login: 'alexmorgan' } });
    expect(calls.sent[0]!.request).toMatchObject({ method: 'POST', path: '/graphql', repo: 'acme/api', graphql: 'Viewer' });
    const refused = await calls.graphql(link, alex, 'acme/api', op, { ok: false }).catch((e: unknown) => e);
    expect((refused as ProviderError).status).toBe(403);
    expect((refused as ProviderError).problem?.code).toBe('github_no_access');
  });

  it('finds a provider’s calls', () => {
    const calls = new ScriptedCalls(() => answer(200));
    expect(callsOf({ calls } as never)).toBe(calls);
    expect(callsOf({} as never)).toBeNull();
  });
});

describe("a person's refusal in Otterflo's words", () => {
  const expectThrown = (fn: () => never) => {
    try {
      fn();
    } catch (error) {
      return error as AppError;
    }
    throw new Error('did not throw');
  };

  it('401: github_reconnect', () => {
    const error = expectThrown(() => personRefusal(new ProviderError(401, 'GitHub answered 401'), alex, 'acme/api'));
    expect(error.code).toBe('github_reconnect');
    expect(error.getStatus()).toBe(401);
    expect(error.message).toBe('Your GitHub sign-in ended. Connect GitHub again to act as yourself.');
  });

  it('403 and 404: github_no_access, in the action’s words, with whether the App could', () => {
    const merge = expectThrown(() => personRefusal(new ProviderError(404, 'GitHub answered 404'), alex, 'acme/api', { action: 'merge', appAllowed: true }));
    expect(merge.code).toBe('github_no_access');
    expect(merge.getStatus()).toBe(403);
    expect(merge.message).toBe("Your GitHub account alexmorgan can't merge in acme/api.");
    expect(merge.details).toEqual({ details: { login: 'alexmorgan', appAllowed: true } });
    const plain = expectThrown(() => personRefusal(new ProviderError(403, 'GitHub answered 403'), alex, 'acme/api'));
    expect(plain.details).toEqual({ details: { login: 'alexmorgan', appAllowed: false } });
  });

  it('403 with X-GitHub-SSO: github_sso_required, as the call worded it', () => {
    const problem = new AppError('github_sso_required', 'acme requires single sign-on.', 403, { details: { url: 'https://github.com/orgs/acme/sso', organization: 'acme' } });
    const error = expectThrown(() => personRefusal(new ProviderError(403, 'GitHub answered 403', problem), alex, 'acme/api'));
    expect(error).toBe(problem);
  });

  it("rethrows what isn't a person's refusal", () => {
    const conflict = new ProviderError(409, 'Head branch was modified');
    expect(expectThrown(() => personRefusal(conflict, alex, 'acme/api'))).toBe(conflict);
    const asApp = new ProviderError(404, 'GitHub answered 404');
    expect(expectThrown(() => personRefusal(asApp, app, 'acme/api'))).toBe(asApp);
  });
});

describe('the helpers', () => {
  it("reads GitHub's single sign-on header", () => {
    expect(ssoOf('required; url=https://github.com/orgs/acme-co/sso?authorization_request=A1')).toEqual({ url: 'https://github.com/orgs/acme-co/sso?authorization_request=A1', organization: 'acme-co' });
    expect(ssoOf('partial-results; organizations=21955855')).toBeNull();
    expect(ssoOf(null)).toBeNull();
  });

  it('finds the repo of a REST path', () => {
    expect(repoOfPath('/repos/acme/api/pulls/1')).toBe('acme/api');
    expect(repoOfPath('/user')).toBeNull();
  });
});
