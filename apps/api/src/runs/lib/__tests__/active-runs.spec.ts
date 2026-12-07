import { describe, expect, it } from 'vitest';
import {
  type ActiveRunInput,
  type ActiveRunLookups,
  activeRunTitle,
  baseName,
  costUsdOf,
  firstLine,
  helperCounts,
  opensRun,
  placeOf,
  stepTitle,
  stopsRun,
  toActiveRun,
  waitingFor,
} from '../active-runs.js';

const ALEX = 'a1000000-0000-4000-8000-000000000001';
const SAM = 'a1000000-0000-4000-8000-000000000002';
const CLOUD = 'Otterflo cloud';

const chatRun = { kind: 'chat' as const, taskId: null, startedBy: ALEX };
const fixRun = { kind: 'fix' as const, taskId: null, startedBy: ALEX };
const taskRun = { kind: 'task' as const, taskId: 'MKT-1', startedBy: ALEX };
const none = { chatAccess: null, reachesTask: false };

const member = { userId: SAM, role: 'member' as const };
const admin = { userId: SAM, role: 'admin' as const };
const owner = { userId: SAM, role: 'owner' as const };

describe('who opens an active run', () => {
  it('lets the person it works for open every kind', () => {
    for (const run of [chatRun, fixRun, taskRun]) expect(opensRun(run, { userId: ALEX, role: 'member' }, none)).toBe(true);
  });

  it("opens a chat run to the chat's readers only, whatever their role", () => {
    expect(opensRun(chatRun, member, { ...none, chatAccess: 'view' })).toBe(true);
    expect(opensRun(chatRun, member, { ...none, chatAccess: 'reply' })).toBe(true);
    expect(opensRun(chatRun, member, none)).toBe(false);
    // An owner or admin only sees that someone else's chat run exists: it isn't theirs to open.
    expect(opensRun(chatRun, admin, none)).toBe(false);
    expect(opensRun(chatRun, owner, none)).toBe(false);
  });

  it('keeps a fix run to its person: it has no chat to share', () => {
    expect(opensRun(fixRun, member, none)).toBe(false);
    expect(opensRun(fixRun, owner, none)).toBe(false);
  });

  it("opens a task run to owners, admins and members who reach its team", () => {
    expect(opensRun(taskRun, owner, none)).toBe(true);
    expect(opensRun(taskRun, admin, none)).toBe(true);
    expect(opensRun(taskRun, member, { ...none, reachesTask: true })).toBe(true);
    expect(opensRun(taskRun, member, none)).toBe(false);
    // A task run with no task reads as a chat run.
    expect(opensRun({ ...taskRun, taskId: null }, admin, none)).toBe(false);
  });
});

describe('who stops an active run', () => {
  it('lets its person, owners and admins stop any run they open', () => {
    for (const run of [chatRun, fixRun, taskRun]) {
      expect(stopsRun(run, { userId: ALEX, role: 'member' }, none)).toBe(true);
      expect(stopsRun(run, admin, { chatAccess: 'view', reachesTask: true })).toBe(true);
      expect(stopsRun(run, owner, { chatAccess: 'view', reachesTask: true })).toBe(true);
    }
  });

  it("lets a chat's creator stop its runs, but not a member it is shared with", () => {
    expect(stopsRun(chatRun, member, { ...none, chatAccess: 'owner' })).toBe(true);
    expect(stopsRun(chatRun, member, { ...none, chatAccess: 'reply' })).toBe(false);
    expect(stopsRun(chatRun, member, { ...none, chatAccess: 'view' })).toBe(false);
  });

  it("doesn't let a teammate stop someone else's task run", () => {
    expect(stopsRun(taskRun, member, { ...none, reachesTask: true })).toBe(false);
  });
});

describe('how an active run reads', () => {
  const run: ActiveRunInput = {
    id: 'r1000000-0000-4000-8000-000000000001',
    kind: 'chat',
    status: 'running',
    chatId: 'c1000000-0000-4000-8000-000000000001',
    taskId: null,
    routineId: null,
    writeScope: null,
    instruction: '\n  Draft the launch plan for Acme\nwith three emails',
    agent: { id: 'otterflo', name: 'Otterflo' },
    startedBy: ALEX,
    usage: { costCents: 42 },
    startedAt: new Date('2026-12-03T10:00:00Z'),
    createdAt: new Date('2026-12-03T09:59:00Z'),
  };
  const lookups: ActiveRunLookups = {
    viewerId: ALEX,
    startedByName: 'Alex Morgan',
    chatTitle: null,
    taskTitle: null,
    routineName: null,
    approvalForViewer: null,
    waitsForPlace: false,
    location: null,
    step: null,
    showsSteps: true,
    canStop: true,
  };

  it("names a chat by its title, else its message's first line, else Chat", () => {
    expect(activeRunTitle(run, { ...lookups, chatTitle: 'Launch plan' })).toBe('Launch plan');
    expect(activeRunTitle(run, lookups)).toBe('Draft the launch plan for Acme');
    expect(activeRunTitle({ ...run, instruction: '  ' }, lookups)).toBe('Chat');
    expect(firstLine('x'.repeat(100), 80)).toBe(`${'x'.repeat(79)}…`);
    expect(firstLine(null)).toBeNull();
  });

  it("names a task by its title (else its ID), a fix by its file, and a routine's run by the routine", () => {
    const task = { ...run, kind: 'task' as const, chatId: null, taskId: 'MKT-1' };
    expect(activeRunTitle(task, { ...lookups, taskTitle: 'Draft launch emails' })).toBe('Draft launch emails');
    expect(activeRunTitle(task, lookups)).toBe('MKT-1');
    const fix = { ...run, kind: 'fix' as const, chatId: null, writeScope: { path: '/Marketing/Spring/Instagram feed ad 4:5.html', file: true } };
    expect(activeRunTitle(fix, lookups)).toBe('Fixing Instagram feed ad 4:5.html');
    expect(activeRunTitle({ ...fix, writeScope: null }, lookups)).toBe('Fixing a file');
    expect(activeRunTitle({ ...task, routineId: 'o1' }, { ...lookups, routineName: 'Weekly digest', taskTitle: 'Draft launch emails' })).toBe('Weekly digest');
    expect(activeRunTitle({ ...task, routineId: 'o1' }, lookups)).toBe('Routine');
    expect(baseName('/Marketing/plan.md')).toBe('plan.md');
  });

  it("waits for the viewer's answer to a card first, then for its person's choice of place", () => {
    expect(waitingFor(run, { ...lookups, approvalForViewer: 'Save plan.md', waitsForPlace: true })).toEqual({ kind: 'approval', label: 'Save plan.md' });
    expect(waitingFor(run, { ...lookups, waitsForPlace: true })).toEqual({ kind: 'place', label: 'Choose where it runs' });
    // Someone else's run waiting for a place doesn't wait for this viewer.
    expect(waitingFor(run, { ...lookups, viewerId: SAM, waitsForPlace: true })).toBeNull();
    expect(waitingFor(run, lookups)).toBeNull();
  });

  it('says where it runs: its placement, else Otterflo cloud', () => {
    expect(placeOf({ kind: 'mac', name: "Alex's MacBook Pro" }, CLOUD)).toEqual({ kind: 'mac', name: "Alex's MacBook Pro" });
    expect(placeOf({ kind: 'server', name: 'Build box' }, CLOUD)).toEqual({ kind: 'server', name: 'Build box' });
    expect(placeOf(null, CLOUD)).toEqual({ kind: 'cloud', name: CLOUD });
    expect(placeOf({ kind: 'somewhere', name: 'Odd' }, CLOUD)).toEqual({ kind: 'cloud', name: CLOUD });
  });

  it("gives its cost in dollars, or null when it has no price, and its newest step's line", () => {
    expect(costUsdOf({ costCents: 42 })).toBe(0.42);
    expect(costUsdOf({ costCents: 0 })).toBe(0);
    expect(costUsdOf({ costCents: null })).toBeNull();
    expect(costUsdOf(null)).toBeNull();
    expect(stepTitle({ title: 'Read brief.md', tool: { name: 'read_file' } })).toBe('Reading brief.md');
    expect(stepTitle({ title: '', tool: { name: 'read_file' } })).toBe('Reading a file');
    expect(stepTitle({})).toBeNull();
    expect(stepTitle(null)).toBeNull();
  });

  it("names the newest step as the run view does, for every agent", () => {
    // Otterflo's own tools, with what they act on from the title or the paths.
    expect(stepTitle({ title: 'Read /Marketing/brand.md', tool: { name: 'read_file', server: 'otterflo' } })).toBe('Reading brand.md');
    expect(stepTitle({ title: 'Read task MKT-1', tool: { name: 'get_task', server: 'otterflo' } })).toBe('Opening MKT-1');
    expect(stepTitle({ title: 'Get task', tool: { name: 'get_task', server: 'otterflo' }, paths: ['/Marketing/tasks/MKT-1 Find 10 videos.md'] })).toBe('Opening MKT-1');
    // Claude Code's, Codex's and OpenCode's, as the runner names them, with the workspace paths it mapped.
    expect(stepTitle({ title: 'Read Marketing/brand.md', tool: { name: 'read', server: 'sandbox' }, paths: ['/Marketing/brand.md'] })).toBe('Reading brand.md');
    expect(stepTitle({ title: 'Search the web for "launch videos"', tool: { name: 'websearch', server: 'sandbox' } })).toBe('Searching the web for "launch videos"');
    expect(stepTitle({ title: 'Run npm test', tool: { name: 'shell', server: 'sandbox' } })).toBe('Running the tests');
    expect(stepTitle({ title: 'TodoWrite', tool: { name: 'TodoWrite', server: 'agent' } })).toBe('Updating the plan');
    // A tool the names don't know keeps the agent's own title, never `server: tool`.
    expect(stepTitle({ title: 'Look up the weather in Lisbon', tool: { name: 'weather', server: 'acme-weather' } })).toBe('Look up the weather in Lisbon');
    expect(stepTitle({ title: 'acme-weather: lookup_city', tool: { name: 'lookup_city', server: 'acme-weather' } })).toBe('Lookup city');
  });

  it('builds a row with only the targets that apply, the step only where the viewer may read it', () => {
    expect(toActiveRun(run, { ...lookups, step: { title: 'Read brief.md' } }, CLOUD)).toEqual({
      id: run.id,
      kind: 'chat',
      title: 'Draft the launch plan for Acme',
      target: { chatId: run.chatId },
      status: 'running',
      waiting: null,
      currentStep: 'Read brief.md',
      place: { kind: 'cloud', name: CLOUD },
      startedAt: run.startedAt,
      costUsd: 0.42,
      agent: { id: 'otterflo', name: 'Otterflo' },
      startedBy: { userId: ALEX, name: 'Alex Morgan' },
      canStop: true,
      helpers: null,
    });
    expect(toActiveRun(run, { ...lookups, step: { title: 'Read brief.md' }, showsSteps: false }, CLOUD).currentStep).toBeNull();
    // Queued: it hasn't started, so its time runs from when it was made.
    const queued = toActiveRun({ ...run, status: 'queued', startedAt: null }, lookups, CLOUD);
    expect(queued).toMatchObject({ status: 'queued', startedAt: run.createdAt });
    const routine = toActiveRun({ ...run, kind: 'task', chatId: null, taskId: 'MKT-1', routineId: 'o1' }, { ...lookups, routineName: 'Weekly digest' }, CLOUD);
    expect(routine).toMatchObject({ kind: 'routine', title: 'Weekly digest', target: { taskId: 'MKT-1', routineId: 'o1' } });
    const fix = toActiveRun({ ...run, kind: 'fix', chatId: null, writeScope: { path: '/Marketing/plan.md', file: true } }, lookups, CLOUD);
    expect(fix).toMatchObject({ kind: 'fix', title: 'Fixing plan.md', target: { path: '/Marketing/plan.md' } });
  });

  it('lists a lead waiting for its agents as such, with how many are going, no step and nothing for the viewer to do', () => {
    const waiting = toActiveRun(
      { ...run, status: 'waiting_helpers' },
      { ...lookups, step: { title: 'Read brief.md' }, location: { kind: 'mac', name: "Alex's MacBook Pro" }, helpers: { going: 2, total: 3 } },
      CLOUD,
    );
    expect(waiting).toMatchObject({
      status: 'waiting_helpers',
      waiting: null,
      // Its last step ended its turn: it isn't what it does now.
      currentStep: null,
      // Where it ran, and wakes.
      place: { kind: 'mac', name: "Alex's MacBook Pro" },
      helpers: { going: 2, total: 3 },
      canStop: true,
    });
    // A lead still at work keeps its step, with its agents beside it.
    const working = toActiveRun(run, { ...lookups, step: { title: 'Read brief.md' }, helpers: { going: 1, total: 1 } }, CLOUD);
    expect(working).toMatchObject({ status: 'running', currentStep: 'Read brief.md', helpers: { going: 1, total: 1 } });
    // A run that parked to ask its person with a card still says the card waits for them.
    expect(toActiveRun({ ...run, status: 'waiting_helpers' }, { ...lookups, approvalForViewer: 'Publish it?' }, CLOUD).waiting).toEqual({ kind: 'approval', label: 'Publish it?' });
  });

  it("counts each lead's agents from the database's rows", () => {
    const counts = helperCounts([
      { run_id: 'lead-1', total: 3, going: 2 },
      { run_id: 'lead-2', total: '4', going: '0' },
    ]);
    expect(counts.get('lead-1')).toEqual({ going: 2, total: 3 });
    expect(counts.get('lead-2')).toEqual({ going: 0, total: 4 });
    expect(counts.has('lead-3')).toBe(false);
  });
});
