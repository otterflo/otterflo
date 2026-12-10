import { describe, expect, it } from 'vitest';
import type { AgentDefinition } from '@otterflo/agent-registry';
import { toAgentEntry } from '../agents.service.js';

const builtIn = { id: 'otterflo', name: 'Otterflo', kind: 'builtin', builtIn: true, available: true, verified: true, modelProviders: ['anthropic', 'openai', 'google', 'mistral', 'openai-compatible'] } as unknown as AgentDefinition;
const coding = { id: 'claude-code', name: 'Claude Code', kind: 'coding', builtIn: false, available: true, verified: true, modelProviders: ['anthropic'] } as unknown as AgentDefinition;
const report = { sandboxes: true };
const models = [
  { provider: 'anthropic', id: 'claude-sonnet-5-5' },
  { provider: 'anthropic', id: 'claude-opus-5-5' },
];

describe('the agents list and Auto', () => {
  it('offers Auto first for the built-in agent when it has a choice', () => {
    expect(toAgentEntry(builtIn, report, [], models).models).toEqual([
      { id: 'auto', name: 'Auto', provider: 'auto' },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', provider: 'anthropic' },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'anthropic' },
    ]);
  });

  it('never for another agent, nor with one model', () => {
    expect(toAgentEntry(coding, report, [], models).models.map((model) => model.id)).toEqual(['claude-sonnet-5-5', 'claude-opus-5-5']);
    expect(toAgentEntry(builtIn, report, [], [models[0]!]).models.map((model) => model.id)).toEqual(['claude-sonnet-5-5']);
  });
});
