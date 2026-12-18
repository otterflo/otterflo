import { describe, expect, it } from 'vitest';
import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import { ModelRegistry, ModelRuntime } from '@earendil-works/pi-coding-agent';
import { registerProxyModels } from '../model.js';
import { effortLines, loadRouter, routedModel, RouterLoadError, routerLoader, routingCandidates } from '../router-hook.js';
import { ULTRA_CHECK_LINE } from '../routing/index.js';
import { parseRunFile } from '../run-file.js';

const candidate = (id: string, api = 'anthropic') => ({ provider: api === 'anthropic' ? 'anthropic' : 'openai', id, api, baseUrl: 'http://proxy/v1', apiKey: 'ofp_x', thinking: 'low', images: true });

describe('the routing hook', () => {
  it("names every chat model the routing table may pick: the table's and the default, never the decision model", () => {
    const routing = {
      classifier: candidate('gpt-6-luna', 'openai'),
      classes: ['quick', 'writing'],
      table: { quick: { low: [candidate('claude-haiku-5-5')], high: [candidate('claude-sonnet-5-5'), { id: 'broken' }] }, writing: { medium: [candidate('claude-opus-5-5')] } },
      default: candidate('claude-sonnet-5-5'),
    };
    expect(routingCandidates(routing).map((model) => model.id)).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
    expect(routingCandidates(routing)[1]).toEqual({ provider: 'anthropic', id: 'claude-haiku-5-5', api: 'anthropic', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x', images: true });
    expect(routingCandidates({ classifier: null })).toEqual([]);
  });

  it('loads the router module when the build has it, and finds none when it does not', async () => {
    await expect(routerLoader('./routing-not-built/index.js')()).resolves.toBeNull();
    // A router that is there but broken fails the run, saying so: never a quiet fallback.
    await expect(routerLoader('../test/fixtures/routers/broken.js')()).rejects.toThrow(RouterLoadError);
    await expect(routerLoader('../test/fixtures/routers/broken.js')()).rejects.toThrow(/its model router could not load: .*not-built/);
    await expect(routerLoader('../test/fixtures/routers/throwing.js')()).rejects.toThrow('its model router could not load: The routing table is not valid.');
    await expect(routerLoader('../test/fixtures/routers/no-create.js')()).rejects.toThrow('its model router has no createRouter.');
    // ./routing is its own module: this build may or may not have it yet.
    const router = await loadRouter();
    expect(router === null || typeof router.createRouter === 'function').toBe(true);
  });

  it("takes the effort's prompt lines from the module, `medium` without an effort, and none without the module", () => {
    const seen: string[] = [];
    const router = {
      createRouter: () => null,
      effortPromptLines: (effort: string) => {
        seen.push(effort);
        return effort === 'ultra' ? ['Before you answer, check your result.', 7, ''] : [];
      },
    };
    expect(effortLines(router, 'ultra')).toEqual(['Before you answer, check your result.']);
    expect(effortLines(router, null)).toEqual([]);
    expect(seen).toEqual(['ultra', 'medium']);
    expect(effortLines({ createRouter: () => null }, 'ultra')).toEqual([]);
    expect(effortLines(null, 'ultra')).toEqual([]);
  });

  it("gives the router's candidates what Pi's catalog knows of them, after the run's own model of their provider", async () => {
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
    const file = parseRunFile({
      version: 1,
      run: { id: 'r', kind: 'chat', agent: { name: 'Otterflo' } },
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' },
      routing: { classes: ['quick'], table: { quick: { low: [candidate('claude-haiku-4-5')] } }, default: candidate('claude-sonnet-5-5') },
      effort: 'low',
    });
    // As the session does: the run's model first, then the router's.
    registerProxyModels(runtime, [file.model]);
    const router = {
      createRouter: () => ({ provider: 'otterflo', id: 'auto', name: 'Auto', route: () => ({ model: runtime.getModel('anthropic', 'claude-haiku-4-5')!, thinkingLevel: 'low' }) }),
    };
    const auto = await routedModel(runtime, file, router as never);
    expect(auto).toMatchObject({ provider: 'otterflo', id: 'auto' });
    expect(runtime.getModel('anthropic', 'claude-haiku-4-5')).toMatchObject({ baseUrl: 'http://proxy', reasoning: true, contextWindow: 200_000, maxTokens: 64_000 });
  });

  it('keeps the run on its own model when the router has no usable default, or there is no routing', async () => {
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
    const file = parseRunFile({
      version: 1,
      run: { id: 'r', kind: 'chat', agent: { name: 'Otterflo' } },
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' },
      routing: { classes: ['quick'], table: {}, default: null },
      effort: 'low',
    });
    const efforts: string[] = [];
    const none = { createRouter: (_routing: Record<string, unknown>, effort: string) => (efforts.push(effort), null) };
    await expect(routedModel(runtime, file, none as never)).resolves.toBeNull();
    expect(efforts).toEqual(['low']);
    await expect(routedModel(runtime, { ...file, routing: null }, none as never)).resolves.toBeNull();
    await expect(routedModel(runtime, file, null)).resolves.toBeNull();
    expect(efforts).toEqual(['low']);
  });

  it('tells the router a run with repos is code work, and one without is not', async () => {
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
    const base = {
      version: 1,
      run: { id: 'r', kind: 'chat', agent: { name: 'Otterflo' } },
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' },
      routing: { classes: ['quick'], table: {}, default: null },
    };
    const sandbox = { workspace: '/workspace', scratch: '/home/agent/scratch' };
    const repo = { path: '/workspace/Engineering/app', repo: 'acme/app', branch: 'otterflo/chat-1a2b3c4d-fix-login', base: 'main' };
    const seen: unknown[] = [];
    const router = { createRouter: (_routing: Record<string, unknown>, _effort: string, options?: unknown) => (seen.push(options), null) };
    await routedModel(runtime, parseRunFile({ ...base, sandbox: { ...sandbox, repos: [repo] } }), router as never);
    await routedModel(runtime, parseRunFile({ ...base, sandbox }), router as never);
    await routedModel(runtime, parseRunFile(base), router as never);
    expect(seen).toEqual([{ code: true }, { code: false }, { code: false }]);
  });
});

describe("the routing hook with this build's router (./routing)", () => {
  it("runs an Auto run on the router's virtual model, which picks the class's model at the run's effort", async () => {
    const router = await loadRouter();
    expect(router).not.toBeNull();
    expect(effortLines(router, 'ultra')).toEqual([ULTRA_CHECK_LINE]);
    expect(effortLines(router, 'high')).toEqual([]);
    const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
    const file = parseRunFile({
      version: 1,
      run: { id: 'r', kind: 'chat', agent: { name: 'Otterflo' } },
      model: { provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' },
      effort: 'high',
      routing: {
        classes: ['quick', 'writing', 'analysis'],
        table: {
          quick: { high: [candidate('claude-haiku-5-5')] },
          writing: { high: [candidate('claude-sonnet-5-5')] },
          analysis: { high: [candidate('gpt-6.1-terra', 'openai'), candidate('claude-opus-5-5')] },
        },
        default: candidate('claude-sonnet-5-5'),
        classifier: null,
      },
    });
    // As the session does: the run's model first, then the router's.
    registerProxyModels(runtime, [file.model]);
    expect(await routedModel(runtime, file, router)).toMatchObject({ provider: 'otterflo', id: 'auto' });
    // Each routed model is found in Pi's registry under its own provider, as the router looks it up.
    const definition = router!.createRouter(file.routing!, 'high')!;
    const ctx = { modelRegistry: new ModelRegistry(runtime) };
    const routeOf = async (content: string) => {
      const route = (await definition.route({ reason: 'user', messages: [{ role: 'user', content }] } as never, ctx)) as { model: { provider: string; id: string }; thinkingLevel?: string };
      return `${route.model.provider}/${route.model.id} ${route.thinkingLevel}`;
    };
    expect(await routeOf('Hi there')).toBe('anthropic/claude-haiku-5-5 low');
    expect(await routeOf('Analyze the sales data in the attached CSV and compare Q3 with Q4 revenue by region.')).toBe('openai/gpt-6.1-terra low');
  });
});
