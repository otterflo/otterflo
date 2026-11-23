import { describe, expect, it } from 'vitest';
import { instructionsFor, messagesFor } from '../prompt.js';
import { parseRunFile } from '../run-file.js';

const file = (kind: 'chat' | 'task') =>
  parseRunFile({
    version: 1,
    run: { id: 'run-1', kind, taskId: kind === 'task' ? 'MKT-12' : null, agent: { name: 'Scout' } },
    history: [
      { role: 'user', content: 'Look at the plan.', name: 'Priya Shah' },
      { role: 'assistant', content: 'Done.', name: 'Scout' },
      { role: 'user', content: 'Shorter, please.', name: 'Sam Lee' },
    ],
    person: { name: 'Priya Shah' },
    workspace: { name: 'Acme' },
    model: { provider: 'anthropic', id: 'm', api: 'anthropic', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' },
    mcpToolTimeoutMs: 1,
  });

describe('the prompt', () => {
  it('says who the agent works for, where, and what kind of run it is', () => {
    const now = new Date('2026-11-23T12:00:00Z');
    const chat = instructionsFor(file('chat'), now);
    expect(chat.startsWith('You are Scout, the built-in agent of the Otterflo workspace "Acme". You work for Priya Shah.')).toBe(true);
    expect(chat).toContain('Answer in the chat.');
    expect(chat).toContain("Some actions wait for Priya Shah's approval.");
    expect(chat.endsWith('Today is 2026-11-23.')).toBe(true);
    expect(instructionsFor(file('task'), now)).toContain('You are working on a task (MKT-12). Do the work, then say briefly what you did.');
  });

  it("puts the chat so far before the person's message, naming other people", () => {
    expect(messagesFor(file('chat'), 'Now save it.')).toEqual([
      { role: 'user', content: 'Look at the plan.' },
      { role: 'assistant', content: 'Done.' },
      { role: 'user', content: 'Sam Lee: Shorter, please.' },
      { role: 'user', content: 'Now save it.' },
    ]);
  });
});
