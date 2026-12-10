import { describe, expect, it } from 'vitest';
import { loadRouter, routingCandidates } from '../router-hook.js';

const candidate = (id: string, api = 'anthropic') => ({ provider: api === 'anthropic' ? 'anthropic' : 'openai', id, api, baseUrl: 'http://proxy/v1', apiKey: 'ofp_x', thinking: 'low', images: true });

describe('the routing hook', () => {
  it("names every model the routing table may pick: the table's, the default and the classifier", () => {
    const routing = {
      classifier: candidate('gpt-6-luna', 'openai'),
      classes: ['quick', 'writing'],
      table: { quick: { low: [candidate('claude-haiku-5-5')], high: [candidate('claude-sonnet-5-5'), { id: 'broken' }] }, writing: { medium: [candidate('claude-opus-5-5')] } },
      default: candidate('claude-sonnet-5-5'),
    };
    expect(routingCandidates(routing).map((model) => model.id)).toEqual(['claude-sonnet-5-5', 'gpt-6-luna', 'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
    expect(routingCandidates(routing)[1]).toEqual({ provider: 'openai', id: 'gpt-6-luna', api: 'openai', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x', images: true });
    expect(routingCandidates({ classifier: null })).toEqual([]);
  });

  it('finds no router until ./routing is there', async () => {
    await expect(loadRouter()).resolves.toBeNull();
  });
});
