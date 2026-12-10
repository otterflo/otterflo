import { describe, expect, it } from 'vitest';
import type { AgentDefinition } from '@otterflo/agent-registry';
import { listedPrice, toAgentEntry } from '../agents.service.js';

const builtIn = { id: 'otterflo', name: 'Otterflo', kind: 'builtin', builtIn: true, available: true, verified: true, modelProviders: ['anthropic', 'openai', 'google', 'mistral', 'openai-compatible'] } as unknown as AgentDefinition;
const coding = { id: 'claude-code', name: 'Claude Code', kind: 'coding', builtIn: false, available: true, verified: true, modelProviders: ['anthropic'] } as unknown as AgentDefinition;
const report = { sandboxes: true };
const models = [
  { provider: 'anthropic', id: 'claude-sonnet-5-5' },
  { provider: 'anthropic', id: 'claude-opus-5-5' },
];

const NOW = new Date('2026-12-10T12:00:00Z');

describe('the agents list and Auto', () => {
  it('offers Auto first for the built-in agent when it has a choice', () => {
    expect(toAgentEntry(builtIn, report, [], models, NOW).models).toEqual([
      { id: 'auto', name: 'Auto', provider: 'auto', price: null },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', provider: 'anthropic', price: { input: 2, output: 10 } },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic', price: { input: 4, output: 20 } },
    ]);
  });

  it('never for another agent, nor with one model', () => {
    expect(toAgentEntry(coding, report, [], models).models.map((model) => model.id)).toEqual(['claude-sonnet-5-5', 'claude-opus-5-5']);
    expect(toAgentEntry(builtIn, report, [], [models[0]!]).models.map((model) => model.id)).toEqual(['claude-sonnet-5-5']);
  });
});

describe("the agents list's prices", () => {
  it("gives each model today's price per million tokens, for pickers", () => {
    expect(listedPrice('anthropic', 'claude-haiku-5-5', NOW)).toEqual({ input: 0.1, output: 0.5 });
    // A price change counts from its day.
    expect(listedPrice('google', 'gemini-4-carbon', new Date('2026-11-30T12:00:00Z'))).toEqual({ input: 2, output: 10 });
    expect(listedPrice('google', 'gemini-4-carbon', NOW)).toEqual({ input: 4, output: 20 });
  });

  it('has none for a model the table has no price for', () => {
    expect(listedPrice('openai-compatible', 'team-model', NOW)).toBeNull();
    const own = toAgentEntry(coding, report, [], [{ provider: 'anthropic', id: 'claude-unknown-9' }], NOW);
    expect(own.models).toEqual([{ id: 'claude-unknown-9', name: 'claude-unknown-9', provider: 'anthropic', price: null }]);
  });
});
