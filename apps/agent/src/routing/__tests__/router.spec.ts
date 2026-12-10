import { describe, expect, it, vi } from 'vitest';
import { candidatesFor, createRouter, worthSwitching } from '../router.js';
import { parseRouting } from '../parse.js';
import type { RouteDecision, RouteRequest, RoutedModel } from '../types.js';
import { assistant, registry, routingFile, user } from './fixtures.js';

const JEV = { provider: 'typesafe', id: 'jev-latest', api: 'typesafe-system-one', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' };
const sonnet: RoutedModel = { provider: 'anthropic', id: 'claude-sonnet-5-5' };
const opus: RoutedModel = { provider: 'anthropic', id: 'claude-opus-5-5' };
const carbon: RoutedModel = { provider: 'google', id: 'gemini-4-carbon' };

const ask = (content: unknown, extra: Partial<RouteRequest> = {}): RouteRequest => ({ reason: 'user', messages: [user(content)], ...extra });

describe('creating Auto', () => {
  it('is null when the routing cannot be used', () => {
    expect(createRouter(undefined, 'medium')).toBeNull();
    expect(createRouter({ table: {} }, 'medium')).toBeNull();
  });

  it('is a virtual model at the effort’s thinking level, seeing images when a candidate does', () => {
    const auto = createRouter(routingFile(), 'ultra')!;
    expect(auto).toMatchObject({ provider: 'otterflo', id: 'auto', name: 'Auto', thinkingLevels: ['max'], input: ['text', 'image'] });
    expect(createRouter(routingFile(), 'xhigh')!.thinkingLevels).toEqual(['xhigh']);
    expect(createRouter(routingFile(), undefined)!.thinkingLevels).toEqual(['medium']);
  });

  it('needs a registry, from the context or its options', async () => {
    await expect(createRouter(routingFile(), 'medium')!.route(ask('Hi'))).rejects.toThrow('no model registry');
    const viaOptions = createRouter(routingFile(), 'medium', { registry: registry() })!;
    expect((await viaOptions.route(ask('Hi'))).model).toEqual({ provider: 'anthropic', id: 'claude-haiku-5-5' });
  });
});

describe('a message from a person', () => {
  it('picks the first model of its class at the run’s effort, and keeps the class', async () => {
    const auto = createRouter(routingFile(), 'medium')!;
    const quick = await auto.route(ask('Hi!'), { modelRegistry: registry() });
    expect(quick).toEqual({ model: { provider: 'anthropic', id: 'claude-haiku-5-5' }, thinkingLevel: 'low', state: { class: 'quick', by: 'heuristic' } });
    const analysis = await auto.route(ask('Which month was best?\n\nAttached: /Finance/q4.csv'), { modelRegistry: registry() });
    expect(analysis).toEqual({ model: carbon, thinkingLevel: 'medium', state: { class: 'analysis', by: 'heuristic' } });
  });

  it('goes up with the effort', async () => {
    const plan = 'Plan the Q3 roadmap and weigh the trade-offs between the two pricing options';
    const at = async (effort: string) => (await createRouter(routingFile(), effort)!.route(ask(plan), { modelRegistry: registry() })).thinkingLevel;
    expect(await at('medium')).toBe('medium');
    expect(await at('high')).toBe('high');
    expect(await at('xhigh')).toBe('xhigh');
    expect(await at('ultra')).toBe('max');
    // Reasoning has no `low` row: the nearest effort's, lower first, then higher.
    expect(await at('low')).toBe('medium');
    // Nor `max`: xhigh is nearer than ultra (lower first).
    expect(await at('max')).toBe('xhigh');
  });

  it('sends a message with an image to vision, without asking the decision model', async () => {
    const classify = vi.fn();
    const auto = createRouter(routingFile({ classifier: JEV }), 'medium')!;
    const route = await auto.route(ask([{ type: 'text', text: 'What is this?' }, { type: 'image', data: 'x', mimeType: 'image/png' }]), {
      modelRegistry: registry({ classify }),
    });
    expect(route).toMatchObject({ model: sonnet, state: { class: 'vision', by: 'heuristic' } });
    expect(classify).not.toHaveBeenCalled();
  });

  it('asks the decision model when the run has one, and falls back to the heuristic', async () => {
    const auto = createRouter(routingFile({ classifier: JEV }), 'high')!;
    const answering = registry({ classify: vi.fn(async () => ({ stopReason: 'stop', answers: { work: { type: 'choice', choice: 'reasoning', probabilities: { reasoning: 0.9 } } } })) });
    expect(await auto.route(ask('Hi there, quick one'), { modelRegistry: answering })).toEqual({
      model: opus,
      thinkingLevel: 'high',
      state: { class: 'reasoning', by: 'classifier' },
    });
    const failing = registry({ classify: vi.fn(async () => ({ stopReason: 'error', errorMessage: 'unauthorized' })) });
    expect(await auto.route(ask('Hi there, quick one'), { modelRegistry: failing })).toMatchObject({ state: { class: 'quick', by: 'heuristic' } });
  });

  it("points the decision model's provider at the proxy once, before its first call", async () => {
    const calls: string[] = [];
    const registerProvider = vi.fn((name: string) => calls.push(`register ${name}`));
    const classify = vi.fn(async () => {
      calls.push('classify');
      return { stopReason: 'stop', answers: { work: { type: 'choice', choice: 'writing', probabilities: { writing: 0.8 } } } };
    });
    const auto = createRouter(routingFile({ classifier: JEV }), 'medium')!;
    const modelRegistry = registry({ classify, registerProvider });
    await auto.route(ask('Draft the notes'), { modelRegistry });
    await auto.route(ask('And the follow-up'), { modelRegistry });
    expect(calls).toEqual(['register typesafe', 'classify', 'classify']);
    expect(registerProvider).toHaveBeenCalledWith('typesafe', { baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' });
    // Without a decision model, nothing is registered.
    const plain = vi.fn();
    await createRouter(routingFile(), 'medium')!.route(ask('Draft the notes'), { modelRegistry: registry({ registerProvider: plain }) });
    expect(plain).not.toHaveBeenCalled();
  });

  it('returns no new state when the class is the same', async () => {
    const auto = createRouter(routingFile(), 'medium')!;
    const route = await auto.route(ask('Hello again', { state: { class: 'quick', by: 'heuristic' } }), { modelRegistry: registry() });
    expect(route).toEqual({ model: { provider: 'anthropic', id: 'claude-haiku-5-5' }, thinkingLevel: 'low' });
  });

  it('skips a candidate the registry lacks, then the default', async () => {
    const lacking = registry();
    const find = lacking.find;
    lacking.find = (provider, id) => (provider === 'google' ? undefined : find(provider, id));
    const auto = createRouter(routingFile(), 'medium')!;
    expect((await auto.route(ask('Analyze the churn numbers in the spreadsheet'), { modelRegistry: lacking })).model).toEqual(sonnet);
    const empty = { find: () => undefined };
    await expect(auto.route(ask('Hi'), { modelRegistry: empty })).rejects.toThrow("can't find anthropic/claude-sonnet-5-5");
  });

  it('tells onRoute what it decided', async () => {
    const decisions: RouteDecision[] = [];
    const auto = createRouter(routingFile(), 'medium', { onRoute: (decision) => decisions.push(decision) })!;
    await auto.route(ask('Hi!'), { modelRegistry: registry() });
    expect(decisions).toEqual([{ class: 'quick', by: 'heuristic', reason: 'user', model: { provider: 'anthropic', id: 'claude-haiku-5-5' }, thinking: 'low' }]);
  });
});

describe('the rest of a turn', () => {
  const auto = createRouter(routingFile(), 'medium')!;
  const state = { class: 'analysis' as const, by: 'heuristic' as const };

  it('stays on the model that answered for continuations', async () => {
    const route = await auto.route(
      { reason: 'continuation', state, previous: { model: carbon, thinkingLevel: 'medium' }, messages: [user('Analyze it'), assistant('Reading')] },
      { modelRegistry: registry() },
    );
    expect(route).toEqual({ model: carbon, thinkingLevel: 'medium' });
  });

  it('picks by the kept class when the last model is not one of the table’s', async () => {
    const route = await auto.route(
      { reason: 'continuation', state, previous: { model: { provider: 'openai', id: 'gpt-6-luna' } }, messages: [] },
      { modelRegistry: registry() },
    );
    expect(route).toEqual({ model: carbon, thinkingLevel: 'medium' });
  });

  it('retries on the same model, unless it was overloaded, the conversation did not fit, or its endpoint was refused', async () => {
    const failed = (errorMessage: string) => ({ model: carbon, thinkingLevel: 'medium', message: { stopReason: 'error', errorMessage } });
    expect(await auto.route({ reason: 'retry', state, failed: failed('Bad tool schema'), messages: [] }, { modelRegistry: registry() })).toEqual({
      model: carbon,
      thinkingLevel: 'medium',
    });
    expect(await auto.route({ reason: 'retry', state, failed: failed('503 The model is overloaded'), messages: [] }, { modelRegistry: registry() })).toEqual({
      model: sonnet,
      thinkingLevel: 'medium',
    });
    expect(
      await auto.route({ reason: 'retry', state, failed: failed('prompt is too long: 1200000 tokens > 1048576 maximum'), messages: [] }, { modelRegistry: registry() }),
    ).toEqual({ model: sonnet, thinkingLevel: 'medium' });
    // The model proxy refused the model's endpoint: its address is on a private network now.
    expect(
      await auto.route(
        {
          reason: 'retry',
          state,
          failed: failed("403 llm.acme.example is on a private network. This server doesn't allow model endpoints on private networks."),
          messages: [],
        },
        { modelRegistry: registry() },
      ),
    ).toEqual({ model: sonnet, thinkingLevel: 'medium' });
  });

  it('sends calls outside the loop to the model that answered last, else the default, and keeps no state', async () => {
    expect(await auto.route({ reason: 'direct', previous: { model: opus, thinkingLevel: 'high' }, messages: [] }, { modelRegistry: registry() })).toEqual({
      model: opus,
      thinkingLevel: 'high',
    });
    expect(await auto.route({ reason: 'direct', messages: [] }, { modelRegistry: registry() })).toEqual({ model: sonnet, thinkingLevel: 'medium' });
  });
});

describe('helpers', () => {
  it('knows which failures are worth another model', () => {
    expect(worthSwitching({ errorMessage: 'Overloaded' })).toBe(true);
    expect(worthSwitching({ errorMessage: '429 Too Many Requests' })).toBe(true);
    expect(worthSwitching({ errorMessage: "This model's maximum context length is 272000 tokens" })).toBe(true);
    expect(worthSwitching({ errorMessage: "10.0.0.5 is on a private network. This server doesn't allow model endpoints on private networks." })).toBe(true);
    expect(worthSwitching({ errorMessage: 'Invalid tool schema' })).toBe(false);
    expect(worthSwitching(undefined)).toBe(false);
  });

  it('finds the nearest effort a class has', () => {
    const routing = parseRouting(routingFile())!;
    expect(candidatesFor(routing, 'design', 'high').map((c) => c.id)).toEqual(['claude-sonnet-5-5']);
    expect(candidatesFor(routing, 'design', 'max').map((c) => c.id)).toEqual(['claude-opus-5-5']);
    expect(candidatesFor(parseRouting({ ...routingFile(), table: {} })!, 'design', 'high')).toEqual([]);
  });
});
