import { describe, expect, it } from 'vitest';
import { ANSWER_SHAPE, CHECKLIST_LINE, FIX_LINE, guideLine, historyOf, instructionsFor, LEAD_LINE, LINK_LINE, personText, RECORD_LINE, repoSection, sandboxFilesLine, sandboxSection, toolSearchLine, WORK_LINE } from '../prompt.js';
import { parseRunFile, type RunRepo, type RunSandbox } from '../run-file.js';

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

  it("tells a chat's run how its answer reads: a heading per part, and lists of records as each record's link with a note, related tasks as a range", () => {
    const now = new Date('2026-12-14T12:00:00Z');
    expect(ANSWER_SHAPE).toContain("start each item with the record's link, then one or two sentences about it");
    expect(ANSWER_SHAPE).toContain('write related tasks as a range: [MKT-2](url) – [MKT-5](url)');
    expect(instructionsFor(file('chat', true), { now, canPost: true })).toContain(ANSWER_SHAPE);
    expect(instructionsFor(file('chat', true), { now, canPost: false })).toContain(ANSWER_SHAPE);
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

  it('tells chat and task runs which Otterflo tool each kind of work goes to; a fix run only fixes its file', () => {
    const now = new Date('2026-12-18T12:00:00Z');
    for (const kind of ['chat', 'task'] as const) expect(instructionsFor(file(kind), { now })).toContain(WORK_LINE);
    expect(instructionsFor(file('fix'), { now })).not.toContain(WORK_LINE);
    for (const tool of ['design_create', 'create_task', 'update_task', 'search_files', 'ask_person', 'remember', 'save_skill', 'create_routine', 'generate_image']) expect(WORK_LINE).toContain(tool);
  });

  it('tells chat and task runs to link what they mention with the url its tool gave; a fix run talks to nobody', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    expect(LINK_LINE).toContain('link it with the url its tool gave, such as [MKT-1 Find 10 social media videos](url)');
    expect(instructionsFor(file('chat'), { now })).toContain(LINK_LINE);
    expect(instructionsFor(file('task'), { now })).toContain(LINK_LINE);
    expect(instructionsFor(file('chat', true), { now, canPost: true })).toContain(LINK_LINE);
    expect(instructionsFor(file('fix', true), { now, canPost: true })).not.toContain(LINK_LINE);
  });

  it("tells a chat's run to put records it read from a plugin in record blocks; task and fix runs don't draw them", () => {
    const now = new Date('2026-12-14T12:00:00Z');
    expect(RECORD_LINE).toContain('```record block of JSON');
    expect(RECORD_LINE).toContain('"columns"');
    expect(RECORD_LINE).toContain('fields the person asked about first');
    expect(RECORD_LINE).toContain('Never put secrets, tokens or passwords in one.');
    expect(instructionsFor(file('chat'), { now })).toContain(RECORD_LINE);
    expect(instructionsFor(file('chat', true), { now, canPost: true })).toContain(RECORD_LINE);
    expect(instructionsFor(file('task'), { now })).not.toContain(RECORD_LINE);
    expect(instructionsFor(file('fix', true), { now, canPost: true })).not.toContain(RECORD_LINE);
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

  it('gives the chat so far, naming other people, and names a message sent while it works the same way', () => {
    expect(historyOf(file('chat'))).toEqual([
      { role: 'user', text: 'Look at the plan.' },
      { role: 'assistant', text: 'Done.' },
      { role: 'user', text: 'Sam Taylor: Shorter, please.' },
    ]);
    expect(personText(file('chat'), 'Dana Brooks', 'Use the blue logo.')).toBe('Dana Brooks: Use the blue logo.');
    expect(personText(file('chat'), 'Alex Morgan', 'Use the blue logo.')).toBe('Use the blue logo.');
    expect(personText(file('chat'), null, 'Use the blue logo.')).toBe('Use the blue logo.');
  });

  it('keeps a checklist and finds more tools, except in a fix run', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const chat = instructionsFor(file('chat'), { now });
    expect(chat).toContain(CHECKLIST_LINE);
    expect(chat).toContain('for work with three or more steps'.replace('f', 'F'));
    expect(chat).toContain("When propose_plan's result says your plan was approved, make its steps your checklist.");
    expect(chat).toContain(toolSearchLine(false));
    expect(toolSearchLine(false)).toContain('Find them with tool_search.');
    expect(toolSearchLine(true)).toContain('or with searchTools() in a codemode script');
    const fix = instructionsFor(file('fix'), { now });
    expect(fix).not.toContain('update_checklist');
    expect(fix).not.toContain('tool_search');
  });

  it('tells an agent with a sandbox how to work there: scratch, data code, finished files it checks, codemode', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const sandbox = { workspace: '/workspace', scratch: '/home/agent/scratch', view: 'none' as const, saved: 'none' as const, folder: null, repos: [] };
    const withSandbox = { ...file('chat'), sandbox };
    const prompt = instructionsFor(withSandbox, { now });
    expect(prompt).toContain(sandboxSection(sandbox, false));
    expect(prompt).toContain('Put throwaway scripts, downloads and intermediate data in /home/agent/scratch.');
    expect(prompt).toContain('say where each one is in the workspace, linked with the url its tool gave');
    expect(prompt).toContain('Python 3 with pandas, numpy and matplotlib, or Node');
    expect(prompt).toContain('charts as PNG or SVG, spreadsheets as .xlsx (openpyxl or xlsxwriter), documents as .docx (python-docx) and decks as .pptx (python-pptx)');
    expect(prompt).toContain('Use codemode for bulk work');
    expect(prompt).toContain('background: true');
    // A model that sees images looks at its own chart; one that doesn't checks it with a script.
    expect(sandboxSection(sandbox, true)).toContain('open it with read and look at it');
    expect(sandboxSection(sandbox, false)).not.toContain('open it with read');
    // The guide, the map and the date stay where they were.
    expect(prompt.indexOf('You have a computer')).toBeLessThan(prompt.indexOf('Today is 2026-12-09.'));
    // Without a sandbox (a runner from before it): nothing of it.
    expect(instructionsFor(file('chat'), { now })).not.toContain('You have a computer');
  });

  it('says what its working folder holds and how a finished file reaches people, as the runner says (fix and chat runs included)', () => {
    const box = (view: 'full' | 'folder' | 'none', saved: 'folder' | 'none', workspace = '/workspace', folder: string | null = null) => ({
      workspace,
      scratch: '/home/agent/scratch',
      view,
      saved,
      folder,
      repos: [],
    });
    // A task's folder in the view: saved as it goes, the rest read only, save_file for elsewhere.
    const task = sandboxSection(box('full', 'folder', '/workspace/Marketing/Spring launch', '/Marketing/Spring launch'), false);
    expect(task).toContain('Your working folder is /workspace/Marketing/Spring launch.');
    expect(task).toContain('/workspace is a live view of the workspace: every file you can open is there at its workspace path (/workspace/General/notes.md is /General/notes.md)');
    expect(task).toContain('What you save in your working folder is saved to /Marketing/Spring launch as you go; the rest of the view is read only, so save a finished file anywhere else with save_file.');
    expect(task).toContain('never in your working folder: only finished results meant for people go there.');
    // A chat's view: read only, so files for people go through save_file.
    const chat = sandboxSection(box('full', 'none'), false);
    expect(chat).toContain('The view is read only: save a finished file for people with save_file, at a workspace path in a team folder');
    expect(chat).not.toContain('is saved to');
    // A copy of the task's folder, saved when the run ends.
    const copy = sandboxFilesLine(box('folder', 'folder', '/workspace', '/Sales'));
    expect(copy).toBe(
      'It holds a copy of /Sales, and what you save there is saved to /Sales when the run ends. For any other workspace file, fetch_file copies a workspace file into your sandbox (into /home/agent/scratch unless you say where), and save_file saves a file anywhere else in the workspace.',
    );
    expect(sandboxFilesLine(box('folder', 'none', '/workspace', '/Sales'))).toContain('nothing you change there is saved');
    // No workspace files at all (a chat on Docker): fetch_file in, save_file out, never "saved to the workspace".
    const none = sandboxSection(box('none', 'none'), false);
    expect(none).toContain('It holds no workspace files, and nothing in it is saved. fetch_file copies a workspace file into your sandbox');
    expect(none).toContain('save_file saves a finished file from your sandbox to the workspace, at a path in a team folder');
    expect(none).not.toMatch(/what you save there is saved|saved to the workspace for people/);
  });

  describe('the repo section', () => {
    // contracts/builtin-agent.md, "The repo section".
    const app: RunRepo = { path: '/workspace/Engineering/app', repo: 'acme/app', branch: 'otterflo/DEV-12-fix-login', base: 'main', branchMade: true, sparse: false, pushRule: 'allowed' };
    const box = (repos: RunRepo[], view: RunSandbox['view'] = 'full', saved: RunSandbox['saved'] = 'none'): RunSandbox => ({
      workspace: '/workspace',
      scratch: '/home/agent/scratch',
      view,
      saved,
      folder: null,
      repos,
    });
    const now = new Date('2026-12-17T12:00:00Z');

    it('comes only with repos, after the sandbox section and before the effort lines and the date', () => {
      const chat = { ...file('chat'), sandbox: box([app]) };
      const prompt = instructionsFor(chat, { now, effortLines: ['Before you answer, check your result.'] });
      const section = repoSection(chat, chat.sandbox);
      expect(prompt).toContain(section);
      expect(prompt.indexOf('You have a computer')).toBeLessThan(prompt.indexOf('GitHub repos checked out for you:'));
      expect(prompt.indexOf('GitHub repos checked out for you:')).toBeLessThan(prompt.indexOf('Before you answer, check your result.'));
      expect(prompt.indexOf('GitHub repos checked out for you:')).toBeLessThan(prompt.indexOf('Today is 2026-12-17.'));
      expect(instructionsFor({ ...file('chat'), sandbox: box([]) }, { now })).not.toContain('GitHub repos');
      expect(instructionsFor(file('chat'), { now })).not.toContain('GitHub repos');
    });

    it('says where each repo is and on which branch, and that git owns its files: its own tools, not write_file', () => {
      const made = repoSection(file('chat'), box([app]));
      expect(made).toContain('GitHub repos checked out for you:\n- acme/app at /workspace/Engineering/app, on otterflo/DEV-12-fix-login (from main).');
      expect(made).toContain('read and change them there with read, edit, write and bash (a checkout is writable, though the rest of the view is read only).');
      expect(made).toContain("Otterflo's file tools don't see inside a repo folder and write_file refuses there, and nothing there is saved as versions: commit your work on your branch.");
      expect(made).toContain("Before you say you're done, run the project's tests, linter or build when it has them, and fix what fails.");
      // A branch not made yet, and a huge repo checked out sparse.
      const later = repoSection(file('chat'), box([{ ...app, branchMade: false, sparse: true }], 'none'));
      expect(later).toContain(
        '- acme/app at /workspace/Engineering/app, on main. Your work there goes on otterflo/DEV-12-fix-login, made at your first edit or commit (or run git switch -c otterflo/DEV-12-fix-login first). Only its top-level files are checked out: add the folders you need with git sparse-checkout add <folder>.',
      );
      // A working folder that isn't a read-only view needs no word about it.
      expect(later).not.toContain('the rest of the view is read only');
    });

    it('says how the branch reaches GitHub under the push rule, and that a force push asks', () => {
      const allowed = repoSection(file('chat'), box([app]));
      expect(allowed).toContain('When your run ends, Otterflo commits what you left uncommitted and pushes your branch. You may push sooner with git push, to your branch only. Rewriting a pushed branch (a force push) asks Alex Morgan first.');
      const asking = repoSection(file('chat'), box([{ ...app, pushRule: 'ask' }]));
      expect(asking).toContain('pushes your branch, asking Alex Morgan first.');
      expect(asking).toContain('each push asks Alex Morgan, so it may wait a few minutes.');
      const off = repoSection(file('chat'), box([{ ...app, pushRule: 'off' }]));
      expect(off).toContain('Pushing is turned off for you: commit your work on your branch, and Alex Morgan pushes it.');
      expect(off).not.toContain('git push');
      // Repos with rules of their own are named.
      const mixed = repoSection(file('chat'), box([app, { ...app, repo: 'acme/site', pushRule: 'off' }]));
      expect(mixed).toContain('commits what you left uncommitted in acme/app and pushes your branch.');
      expect(mixed).toContain('Pushing is turned off for you in acme/site');
    });

    it('opens and follows a pull request: on request in a chat, at the end for a task', () => {
      const chat = repoSection(file('chat'), box([app]));
      expect(chat).toContain('In a chat nothing opens a pull request on its own: when the work is ready, or when asked, open one with open_pull_request (find it with tool_search).');
      expect(chat).toContain('Follow it with get_pull_request and get_checks. A pull request Otterflo opened is watched (watch_pull_request), so failed checks and reviews come back to this conversation.');
      const task = repoSection(file('task'), box([app], 'folder', 'folder'));
      expect(task).toContain("Otterflo opens the task's pull request when the run ends; to open it sooner, use open_pull_request (find it with tool_search).");
      expect(task).not.toContain('In a chat');
      // contracts/pull-request-review.md, "Agent tools": reviews are answered in their threads.
      for (const section of [chat, task]) {
        expect(section).toContain('list_review_threads names the threads, reply_to_review_comment replies (say what you changed and the commit, as "Fixed in 3f2a1c9.")');
        expect(section).toContain('resolve_review_thread resolves one once it is fixed. update_pull_request changes the title or description, and update_pull_request_branch');
      }
    });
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
