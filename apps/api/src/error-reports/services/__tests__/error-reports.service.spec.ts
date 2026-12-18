import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../../config/lib/env.js';
import { ProviderError } from '../../../github/lib/github-provider.js';
import { errorSinkFor } from '../../lib/error-sink.js';
import type { ErrorSink, SinkEvent } from '../../lib/posthog-sink.js';
import { errorContext, reportFailure } from '../../lib/request-facts.js';
import { ErrorReportsService } from '../error-reports.service.js';

// Fake secrets only, planted where a careless report would pick them up.
const SECRETS = {
  github: 'ghs_FAKEfake0123456789abcdefABCDEF0123',
  key: 'ofk_FAKEfakeFAKEfake0123456789',
  env: 'better-auth-secret-FAKE-not-a-real-one-42',
  query: 'invite-code-FAKE-123',
  email: 'sam.taylor@acme.example',
  bearer: 'FAKEbearerFAKEbearer0123456789',
};

const env = (over: Partial<Env> = {}) => ({ POSTHOG_HOST: 'https://us.i.posthog.com', ...over }) as Env;

class FakeSink implements ErrorSink {
  servers: Array<{ error: Error; event: SinkEvent }> = [];
  browsers: Array<{ error: Error; event: SinkEvent & { handled: boolean; mechanism: string } }> = [];
  shutdowns: number[] = [];
  server(error: Error, event: SinkEvent): void {
    this.servers.push({ error, event });
  }
  browser(error: Error, event: SinkEvent & { handled: boolean; mechanism: string }): void {
    this.browsers.push({ error, event });
  }
  async shutdown(timeoutMs: number): Promise<void> {
    this.shutdowns.push(timeoutMs);
  }
}

/** Everything the sink was handed, as text: what must never hold a planted secret. */
const sent = (sink: FakeSink) =>
  JSON.stringify([...sink.servers, ...sink.browsers].map(({ error, event }) => ({ name: error.name, message: error.message, stack: error.stack, cause: (error.cause as Error | undefined)?.message, event })));

function request(over: Record<string, unknown> = {}) {
  return {
    method: 'POST',
    originalUrl: `/v1/workspaces/ws_acme/files/Finance/payroll.xlsx?token=${SECRETS.query}`,
    url: '/v1/workspaces/ws_acme/files/Finance/payroll.xlsx',
    baseUrl: '',
    route: { path: '/v1/workspaces/:id/files/*' },
    params: { id: 'ws_acme' },
    headers: { authorization: `Bearer ${SECRETS.bearer}`, cookie: `session=${SECRETS.bearer}` },
    body: { content: 'the file itself' },
    actor: { userId: 'user_alex', activeWorkspaceId: 'ws_other', apiKey: null },
    ...over,
  } as never;
}

describe('ErrorReportsService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('creates nothing and loads nothing without a project token', async () => {
    const create = vi.fn();
    expect(await errorSinkFor(env(), [], create)).toBeNull();
    expect(await errorSinkFor(env({ POSTHOG_PROJECT_TOKEN: '   ' as never }), [], create)).toBeNull();
    expect(create).not.toHaveBeenCalled();

    const off = new ErrorReportsService(env(), null, []);
    expect(off.enabled).toBe(false);
    off.unhandled(new Error('boom'), request(), 500);
    off.report('github.pull_list', new Error('refused'));
    off.browser({ source: 'error', name: 'TypeError', message: 'x', stack: null, route: null }, { userId: null, workspaceId: null });
    await off.onApplicationShutdown();
  });

  it('makes the sink with the token and host when one is set', async () => {
    const sink = new FakeSink();
    const create = vi.fn(async () => sink);
    expect(await errorSinkFor(env({ POSTHOG_PROJECT_TOKEN: 'phc_FAKE' }), ['s3cret-value'], create)).toBe(sink);
    expect(create).toHaveBeenCalledWith({ token: 'phc_FAKE', host: 'https://us.i.posthog.com', secrets: ['s3cret-value'] });
  });

  it('captures an unhandled 5xx with ids and the route pattern, scrubbed of every planted secret', () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const sink = new FakeSink();
    const reports = new ErrorReportsService(env({ POSTHOG_PROJECT_TOKEN: 'phc_FAKE', OTTERFLO_CLOUD_SERVICE_TOKEN: 'x'.repeat(16), OTTERFLO_VERSION: '0.28.0' }), sink, [SECRETS.env]);
    const cause = new Error(`the pool said ${SECRETS.env}`);
    const error = new TypeError(`GET with ${SECRETS.github} for ${SECRETS.email} failed`, { cause });
    error.stack = `TypeError: ${SECRETS.key}\n    at handler (/app/dist/files.js:10:5)\n    Authorization: Bearer ${SECRETS.bearer}`;

    reports.unhandled(error, request(), 500);

    expect(sink.servers).toHaveLength(1);
    const { error: reported, event } = sink.servers[0]!;
    expect(reported.name).toBe('TypeError');
    expect(reported.message).toContain('GET with');
    expect(event.distinctId).toBe('user_alex');
    expect(event.properties).toMatchObject({
      service: 'api',
      environment: 'hosted',
      version: '0.28.0',
      kind: 'unhandled',
      handled: false,
      route: '/v1/workspaces/:id/files/*',
      method: 'POST',
      status: 500,
      userId: 'user_alex',
      workspaceId: 'ws_acme',
    });
    const text = sent(sink);
    for (const planted of Object.values(SECRETS)) expect(text).not.toContain(planted);
    expect(text).not.toContain('payroll');
    expect(text).not.toContain('the file itself');
  });

  it("reports a provider's refusal with GitHub's words, status, GraphQL type and path, operation, repo and ids", () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const sink = new FakeSink();
    const reports = new ErrorReportsService(env({ POSTHOG_PROJECT_TOKEN: 'phc_FAKE' }), sink, []);
    const refusal = new ProviderError(422, "GitHub answered RepoPullRequests: Field 'statusCheckRollup' doesn't exist on type 'Commit'", null, {
      operation: 'RepoPullRequests',
      graphqlType: 'undefinedField',
      graphqlErrors: [{ type: 'undefinedField', path: ['query', 'repository', 'rows', 'nodes', 0], message: "Field 'statusCheckRollup' doesn't exist on type 'Commit'" }],
      retryAfterSeconds: 30,
    });

    reports.report('github.pull_list', refusal, { userId: 'user_sam', workspaceId: 'ws_acme', details: { repo: 'acme/api' } });

    const { error, event } = sink.servers[0]!;
    expect(error.message).toBe("GitHub answered RepoPullRequests: Field 'statusCheckRollup' doesn't exist on type 'Commit'");
    expect(event.distinctId).toBe('user_sam');
    expect(event.properties).toMatchObject({
      kind: 'github.pull_list',
      handled: true,
      environment: 'self-hosted',
      githubStatus: 422,
      operation: 'RepoPullRequests',
      githubErrorType: 'undefinedField',
      githubErrorPath: 'query.repository.rows.nodes.0',
      githubErrors: "undefinedField at query.repository.rows.nodes.0: Field 'statusCheckRollup' doesn't exist on type 'Commit'",
      retryAfterSeconds: 30,
      problemCode: null,
      repo: 'acme/api',
      userId: 'user_sam',
      workspaceId: 'ws_acme',
      route: '(none)',
    });
  });

  it("fills the person, the workspace and the route from the request a report is made in, through reportFailure too", () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const sink = new FakeSink();
    const reports = new ErrorReportsService(env({ POSTHOG_PROJECT_TOKEN: 'phc_FAKE' }), sink, []);
    const req = request({ route: { path: '/v1/workspaces/:id/plugins/repos' }, params: { id: 'ws_acme' } });
    errorContext.run({ req, reports }, () => reportFailure('github.provider', new ProviderError(404, 'GitHub answered 404: Not Found'), { answer: "The GitHub App can't see acme/api." }));
    // Outside a request, reportFailure does nothing.
    reportFailure('github.provider', new ProviderError(404, 'GitHub answered 404: Not Found'));

    expect(sink.servers).toHaveLength(1);
    expect(sink.servers[0]!.event.properties).toMatchObject({
      kind: 'github.provider',
      route: '/v1/workspaces/:id/plugins/repos',
      method: 'POST',
      userId: 'user_alex',
      workspaceId: 'ws_acme',
      githubStatus: 404,
      answer: "The GitHub App can't see acme/api.",
    });
  });

  it("relays a web app error as the web's, scrubbed, for the signed-in person", () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const sink = new FakeSink();
    const reports = new ErrorReportsService(env({ POSTHOG_PROJECT_TOKEN: 'phc_FAKE' }), sink, []);
    reports.browser(
      { source: 'boundary', name: 'TypeError', message: `bad ${SECRETS.github}`, stack: `TypeError\n    at f (https://app.otterflo.example/assets/index.js?token=${SECRETS.query}:1:2)`, route: '/w/$workspace/files/$' },
      { userId: 'user_dana', workspaceId: 'ws_acme' },
    );
    const { event } = sink.browsers[0]!;
    expect(event).toMatchObject({ distinctId: 'user_dana', handled: true, mechanism: 'react' });
    expect(event.properties).toMatchObject({ service: 'web', kind: 'web.error', route: '/w/$workspace/files/$', userId: 'user_dana', workspaceId: 'ws_acme' });
    const text = sent(sink);
    expect(text).not.toContain(SECRETS.github);
    expect(text).not.toContain(SECRETS.query);
  });

  it('never fails what made a report when the sink throws', () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const sink = new FakeSink();
    sink.server = () => {
      throw new Error('queue full');
    };
    const reports = new ErrorReportsService(env({ POSTHOG_PROJECT_TOKEN: 'phc_FAKE' }), sink, []);
    expect(() => reports.report('github.pull_list', new Error('x'))).not.toThrow();
    expect(() => reports.report('github.pull_list', new Error('y'))).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('sends what is queued when the app shuts down', async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const sink = new FakeSink();
    await new ErrorReportsService(env({ POSTHOG_PROJECT_TOKEN: 'phc_FAKE' }), sink, []).onApplicationShutdown();
    expect(sink.shutdowns).toEqual([5_000]);
  });
});
