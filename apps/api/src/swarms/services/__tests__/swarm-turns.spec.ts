import { describe, expect, it } from 'vitest';
import { turnsHistory } from '../swarm-turns.service.js';

describe("a woken lead's history", () => {
  const events = [
    { type: 'step.started', data: { title: 'Read pricing.md' } },
    { type: 'message.completed', data: { text: 'Started three helpers.' } },
    { type: 'run.woken', data: { turn: 2 } },
    { type: 'step.started', data: { title: 'Merge DEV-13' } },
    { type: 'message.completed', data: { text: 'Merged the table.' } },
    { type: 'run.woken', data: { turn: 3 } },
  ];
  const prompts = [
    { turn: 2, text: 'Your helpers have news. DEV-13 finished.' },
    { turn: 3, text: 'Your helpers have news. DEV-14 finished.' },
  ];

  it('holds the instruction, each turn’s text with its steps, and the prompts between them, up to the turn it wakes for', () => {
    expect(turnsHistory({ instruction: 'Rebuild the pricing page', agent: 'Claude Code', person: 'Alex Morgan', events, prompts, current: 3 })).toEqual([
      { role: 'user', content: 'Rebuild the pricing page', name: 'Alex Morgan' },
      { role: 'assistant', content: 'Started three helpers.\n\nSteps: Read pricing.md', name: 'Claude Code' },
      { role: 'user', content: 'Your helpers have news. DEV-13 finished.', name: 'Otterflo' },
      { role: 'assistant', content: 'Merged the table.\n\nSteps: Merge DEV-13', name: 'Claude Code' },
    ]);
  });

  it("closes the last turn when the wake's own event isn't stored yet", () => {
    const history = turnsHistory({ instruction: 'Rebuild the pricing page', agent: 'Claude Code', person: 'Alex Morgan', events: events.slice(0, 5), prompts, current: 3 });
    expect(history.at(-1)).toEqual({ role: 'assistant', content: 'Merged the table.\n\nSteps: Merge DEV-13', name: 'Claude Code' });
  });
});
