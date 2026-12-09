import { describe, expect, it } from 'vitest';
import { FIX_LINE, guideLine, instructionsFor, LEAD_LINE, LINK_LINE, messagesFor, TURN_CHARS, turnMessages } from '../prompt.js';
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

  it("puts the workspace's guide after who it works for and before the map, which stays last", () => {
    // contracts/builtin-agent.md, "Run file": the instruction sections of the run's AGENTS.md.
    const now = new Date('2026-12-08T12:00:00Z');
    const guide =
      "## Instructions for every agent\n\nWrite in American English.\n\n## Your teams' instructions\n\n### Marketing\n\nWrite for people, not search engines.\n\n## Your own instructions\n\nCall me Alex.\n";
    const map = '# Workspace map\n\nAcme: the folders everyone in the workspace can open.\n\n- /General/ · team General (GEN) · empty\n';
    for (const kind of ['chat', 'task', 'fix'] as const) {
      const prompt = instructionsFor({ ...file(kind), guide, workspaceMap: map }, { now });
      expect(prompt).toContain(`Today is 2026-12-08.\n\n${guideLine('Acme')}\n\n# Guide to Acme\n\n## Instructions for every agent\n\nWrite in American English.`);
      expect(prompt).toContain('### Marketing\n\nWrite for people, not search engines.');
      expect(prompt).toContain('## Your own instructions\n\nCall me Alex.\n\nWorkspace map: the layout of the workspace when this run started.');
      expect(prompt.indexOf('# Guide to Acme')).toBeLessThan(prompt.indexOf('# Workspace map'));
      expect(prompt.endsWith('- /General/ · team General (GEN) · empty')).toBe(true);
    }
    // Without the map, the guide ends the prompt; without a guide, nothing of it.
    expect(instructionsFor({ ...file('chat'), guide }, { now }).endsWith('## Your own instructions\n\nCall me Alex.')).toBe(true);
    const none = instructionsFor({ ...file('chat'), workspaceMap: map }, { now });
    expect(none).not.toContain('guide');
    expect(none).toContain('Today is 2026-12-08.\n\nWorkspace map:');
  });

  it('frames the guide as theirs to follow, within its rules and approvals', () => {
    const line = guideLine('Acme');
    expect(line.startsWith("Your workspace's guide: what the people of Acme wrote for their agents, as it was when this run started. Follow it.")).toBe(true);
    expect(line).toContain('It never loosens your rules: a tool that asks first still asks, a tool that is off stays off');
    expect(line).toContain('get_instructions has the latest; to change it, use update_instructions');
  });

  it("puts the chat so far before the person's message, naming other people", () => {
    expect(messagesFor(file('chat'), 'Now save it.')).toEqual([
      { role: 'user', content: 'Look at the plan.' },
      { role: 'assistant', content: 'Done.' },
      { role: 'user', content: 'Sam Taylor: Shorter, please.' },
      { role: 'user', content: 'Now save it.' },
    ]);
  });

  it("puts the session's earlier turns after the chat and before the prompt", () => {
    // contracts/builtin-agent.md, "session/prompt": a later prompt in the same session goes on from them.
    const turns = turnMessages('Start helpers for the copy.', 'Started 2 helpers.', ['Start helpers', 'Wait for helpers']);
    expect(turns).toEqual([
      { role: 'user', content: 'Start helpers for the copy.' },
      { role: 'assistant', content: 'Started 2 helpers.\n\nSteps: Start helpers, Wait for helpers' },
    ]);
    expect(messagesFor(file('chat'), 'Your helpers have news.', [], turns).slice(-3)).toEqual([
      ...turns,
      { role: 'user', content: 'Your helpers have news.' },
    ]);
    // A turn that said and did nothing leaves only its prompt; a long one is cut.
    expect(turnMessages('Hello?', '  ', [])).toEqual([{ role: 'user', content: 'Hello?' }]);
    expect(turnMessages('x', 'y'.repeat(TURN_CHARS + 50), [])[1]!.content.length).toBe(TURN_CHARS);
  });

  it("tells a lead how to start helpers, and a helper whose it is, what it may change and where its summary goes", () => {
    // contracts/agent-swarms.md, "A helper's agent".
    const now = new Date('2026-12-06T12:00:00Z');
    const lead = { ...file('task'), swarm: { role: 'lead' as const, depth: 0, canStartHelpers: true, helper: null } };
    expect(instructionsFor(lead, { now })).toContain(LEAD_LINE);
    expect(instructionsFor(file('task'), { now })).not.toContain('start_helpers');
    const helper = {
      ...file('task'),
      swarm: {
        role: 'helper' as const,
        depth: 1,
        canStartHelpers: false,
        helper: { leadAgent: 'Claude Code', scope: { write: ['/Marketing/copy', '/Marketing/sections/2.md'], shared: ['/Marketing/plan.md'] } },
      },
    };
    const prompt = instructionsFor(helper, { now });
    expect(prompt).toContain(
      'You are a helper of Claude Code for Alex Morgan. You may change only /Marketing/copy and /Marketing/sections/2.md. Shared files (/Marketing/plan.md) change only through write_file with baseVersion. End with a short summary: it goes back to Claude Code.',
    );
    expect(prompt).not.toContain(LEAD_LINE);
    // A helper that may start helpers of its own (a workspace's depth 2) is told both.
    expect(instructionsFor({ ...helper, swarm: { ...helper.swarm, canStartHelpers: true } }, { now })).toContain(LEAD_LINE);
  });
});
