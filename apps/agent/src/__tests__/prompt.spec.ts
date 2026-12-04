import { describe, expect, it } from 'vitest';
import { FIX_LINE, instructionsFor, LINK_LINE, messagesFor } from '../prompt.js';
import { parseRunFile } from '../run-file.js';

const file = (kind: 'chat' | 'task' | 'fix', posts?: boolean) =>
  parseRunFile({
    version: 1,
    run: { id: 'run-1', kind, taskId: kind === 'task' ? 'MKT-12' : null, agent: { name: 'Scout' }, ...(posts === undefined ? {} : { posts }) },
    history: [
      { role: 'user', content: 'Look at the plan.', name: 'Alex Morgan' },
      { role: 'assistant', content: 'Done.', name: 'Scout' },
      { role: 'user', content: 'Shorter, please.', name: 'Sam Taylor' },
    ],
    person: { name: 'Alex Morgan' },
    workspace: { name: 'Acme' },
    model: { provider: 'anthropic', id: 'm', api: 'anthropic', baseUrl: 'http://proxy/v1', apiKey: 'ofp_x' },
    mcpToolTimeoutMs: 1,
  });

describe('the prompt', () => {
  it('says who the agent works for, where, and what kind of run it is', () => {
    const now = new Date('2026-11-23T12:00:00Z');
    const chat = instructionsFor(file('chat'), { now });
    expect(chat.startsWith('You are Scout, the built-in agent of the Otterflo workspace "Acme". You work for Alex Morgan.')).toBe(true);
    expect(chat).toContain('Answer in the chat.');
    expect(chat).toContain("Some actions wait for Alex Morgan's approval.");
    expect(chat.endsWith('Today is 2026-11-23.')).toBe(true);
    expect(instructionsFor(file('task'), { now })).toContain('You are working on a task (MKT-12). Do the work, then say briefly what you did.');
    // Without posts, nothing about posting.
    expect(chat).not.toContain('post_message');
    expect(file('chat').run.posts).toBe(false);
  });

  it('tells a run with posts that people see only what it posts', () => {
    const now = new Date('2026-11-23T12:00:00Z');
    const posting = file('chat', true);
    expect(posting.run.posts).toBe(true);
    const chat = instructionsFor(posting, { now, canPost: true });
    expect(chat).toContain('People see only what you post with post_message in the chat.');
    expect(chat).toContain('Your other text is your working notes: people see it only when they open your steps');
    expect(chat).toContain('If you post nothing, your final answer is posted for you.');
    expect(chat).not.toContain('Answer in the chat.');
    const task = instructionsFor(file('task', true), { now, canPost: true });
    expect(task).toContain('You are working on a task (MKT-12). Do the work. People see only what you post with post_message: each post becomes a comment on the task.');
    // post_message turned off for this run: its final answer is what people see.
    const off = instructionsFor(posting, { now, canPost: false });
    expect(off).not.toContain('post_message');
    expect(off).toContain('People see only your final answer: the text you write after your last step.');
  });

  it('tells a fix run to change only its file, ask nothing and end with one sentence, with no posts', () => {
    // contracts/agent-runs.md, "Fix with agent": no chat, and its last text shows where the button was.
    const now = new Date('2026-12-03T12:00:00Z');
    const fix = file('fix', true);
    expect(fix.run.kind).toBe('fix');
    expect(fix.run.posts).toBe(false);
    const prompt = instructionsFor(fix, { now, canPost: true });
    expect(prompt).toContain(FIX_LINE);
    expect(prompt).toContain("don't ask any");
    expect(prompt).toContain("End with one short, plain sentence: what you fixed, or why it can't be fixed.");
    expect(prompt).not.toContain('post_message');
    expect(prompt).not.toContain('Answer in the chat.');
  });

  it('tells chat and task runs to link what they mention with the url its tool gave; a fix run talks to nobody', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    expect(LINK_LINE).toContain('link it with the url its tool gave, such as [MKT-1 Find 10 social media videos](url)');
    expect(instructionsFor(file('chat'), { now })).toContain(LINK_LINE);
    expect(instructionsFor(file('task'), { now })).toContain(LINK_LINE);
    expect(instructionsFor(file('chat', true), { now, canPost: true })).toContain(LINK_LINE);
    expect(instructionsFor(file('fix', true), { now, canPost: true })).not.toContain(LINK_LINE);
  });

  it('ends with the workspace map when the run file has one', () => {
    const now = new Date('2026-11-23T12:00:00Z');
    const map = '# Workspace map\n\nAcme: the folders everyone in the workspace can open.\n\n- /General/ · team General (GEN) · empty\n';
    const withMap = instructionsFor({ ...file('chat'), workspaceMap: map }, { now });
    expect(withMap).toContain('Today is 2026-11-23.\n\nWorkspace map: the layout of the workspace when this run started.');
    expect(withMap.endsWith('- /General/ · team General (GEN) · empty')).toBe(true);
    expect(instructionsFor(file('chat'), { now })).not.toContain('Workspace map');
  });

  it("puts the chat so far before the person's message, naming other people", () => {
    expect(messagesFor(file('chat'), 'Now save it.')).toEqual([
      { role: 'user', content: 'Look at the plan.' },
      { role: 'assistant', content: 'Done.' },
      { role: 'user', content: 'Sam Taylor: Shorter, please.' },
      { role: 'user', content: 'Now save it.' },
    ]);
  });
});
