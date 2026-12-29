import { describe, expect, it } from 'vitest';
import { routineInstruction } from '../../../routines/lib/trigger-text.js';
import type { RunDto } from '../../../runs/dto/runs.dto.js';
import { INTERNAL_EVENT_TYPES, RUN_EVENT_TYPES, type RunEventType, type StoredRunEvent } from '../../../runs/lib/run-events.js';
import {
  attachmentFor,
  canOpenPath,
  ANOTHER_CHAT,
  EVENTS_FOR_READERS,
  GONE_FOLDER,
  hiddenChats,
  hiddenRoots,
  messageRoots,
  newsHiddenBy,
  OPENS_EVERY_FOLDER,
  type Reader,
  readerFor,
  readerOfMessage,
  RunEventsView,
  runFor,
  SEES_EVERY_SOURCE,
  type TeamRoot,
  withMyFiles,
  withoutRoots,
} from '../hidden-parts.js';
import { SEES_NO_SOURCES, useKey } from '../source-uses.js';

const GENERAL = '00000000-0000-4000-8000-0000000000a1';
const FINANCE = '00000000-0000-4000-8000-0000000000a2';
const DESIGN = '00000000-0000-4000-8000-0000000000a3';
const teams: TeamRoot[] = [
  { id: 't1', name: 'General', key: 'GEN', rootId: GENERAL },
  { id: 't2', name: 'Finance', key: 'FIN', rootId: FINANCE },
  { id: 't3', name: 'Design', key: 'DES', rootId: DESIGN },
];
/** A member of General and Design, not Finance. */
const member = readerFor(teams, { all: false, roots: new Set([GENERAL, DESIGN]) });
const owner = readerFor(teams, { all: true, roots: new Set() });

let seq = 0;
const event = (type: string, data: Record<string, unknown>): StoredRunEvent => ({ runId: 'r1', seq: ++seq, type, data });

describe('readers', () => {
  it('open what their access says, and name folders as their teams are named now', () => {
    expect(member.canOpen(GENERAL)).toBe(true);
    expect(member.canOpen(FINANCE)).toBe(false);
    expect(owner.canOpen(FINANCE)).toBe(true);
    expect(member.nameOf(FINANCE)).toBe('Finance');
    expect(member.nameOf('00000000-0000-4000-8000-0000000000ff')).toBe(GONE_FOLDER);
    expect(canOpenPath('/general/plan.md', member)).toBe(true);
    expect(canOpenPath('/Finance/q4.md', member)).toBe(false);
    // A path in no folder of today's teams (renamed, or never one) stays hidden.
    expect(canOpenPath('/Old name/a.md', owner)).toBe(false);
  });
});

describe('attachments', () => {
  it("are hidden from readers who can't open their folder, with the folder's name", () => {
    expect(attachmentFor({ nodeId: 'n1', rootId: GENERAL }, member, false)).toEqual({ nodeId: 'n1' });
    expect(attachmentFor({ nodeId: 'n2', rootId: FINANCE }, member, true)).toEqual({ hidden: true, name: 'Finance' });
    expect(attachmentFor({ nodeId: 'n2', rootId: FINANCE }, owner, false)).toEqual({ nodeId: 'n2' });
  });

  it('attached before sharing (no folder on record), show to their author only', () => {
    expect(attachmentFor({ nodeId: 'n3' }, member, true)).toEqual({ nodeId: 'n3' });
    expect(attachmentFor({ nodeId: 'n3' }, owner, false)).toEqual({ hidden: true, name: null });
  });
});

describe("agents' messages", () => {
  it('depend on the folders their run used before them, or every folder of their person when none are on record', () => {
    expect(messageRoots([GENERAL], [FINANCE])).toEqual([GENERAL]);
    expect(messageRoots([], [FINANCE])).toEqual([]);
    expect(messageRoots(null, [GENERAL, FINANCE])).toEqual([GENERAL, FINANCE]);
  });

  it('are hidden from a reader who can\'t read a chat they quote, named as another chat and never by its title', () => {
    expect(hiddenChats(['c1', 'c2'], new Set(['c1', 'c2', 'c3']))).toEqual([]);
    expect(hiddenChats(['c1', 'c2'], new Set(['c1']))).toEqual([ANOTHER_CHAT]);
    expect(hiddenChats([], new Set())).toEqual([]);
    expect(hiddenChats(null, new Set())).toEqual([]);
    expect(ANOTHER_CHAT).toBe('another chat');
  });
});

describe('messages no agent wrote', () => {
  const MAIL = '00000000-0000-4000-8000-0000000000b1';
  const account = (canUse: boolean) => ({ canUse: () => canUse, nameOf: () => 'sales@acme.example' });
  const from = (authorAgent: { id: string } | null, fields = {}) => ({ role: 'user', content: 'Sum it up.', authorAgent, sourceRoots: null, sourceUses: null, pluginUses: [], ...fields });

  it('hide with the app accounts they are news of', () => {
    const news = from({ id: 'routine' }, { pluginUses: [MAIL] });
    expect(newsHiddenBy(news, [], owner, SEES_NO_SOURCES, account(false))).toEqual({ sources: [], dataSources: [], plugins: ['sales@acme.example'] });
    expect(newsHiddenBy(news, [], owner, SEES_NO_SOURCES, account(true))).toBeNull();
    // An agent's answer has rules of its own.
    expect(newsHiddenBy({ ...news, role: 'assistant' }, [], owner, SEES_NO_SOURCES, account(false))).toBeNull();
  });

  it("never hide when they are a person's own, or a routine's that says only what it was asked", () => {
    for (const agent of [null, { id: 'chatgpt' }, { id: 'routine' }]) expect(newsHiddenBy(from(agent), [FINANCE], member, SEES_NO_SOURCES, account(false))).toBeNull();
  });

  it("hide with the folder they are news of: GitHub's with none on record, with every one their person can open", () => {
    const news = (sourceRoots: string[] | null) => from({ id: 'github' }, { sourceRoots });
    expect(newsHiddenBy(news([FINANCE]), [], member, SEES_NO_SOURCES, account(true))).toEqual({ sources: ['Finance'], dataSources: [] });
    expect(newsHiddenBy(news([FINANCE]), [], owner, SEES_NO_SOURCES, account(true))).toBeNull();
    expect(newsHiddenBy(news([GENERAL]), [GENERAL, FINANCE], member, SEES_NO_SOURCES, account(true))).toBeNull();
    expect(newsHiddenBy(news(null), [GENERAL, FINANCE], member, SEES_NO_SOURCES, account(true))).toEqual({ sources: ['Finance'], dataSources: [] });
    expect(newsHiddenBy(news(null), [GENERAL], member, SEES_NO_SOURCES, account(true))).toBeNull();
  });

  it("hide with the folder a routine heard changes in, and with none on record as GitHub's do", () => {
    const changes = [{ key: 'k', kind: 'file.updated' as const, path: '/Finance/q4.md', by: 'Casey Reed', at: '2026-12-26T09:00:00.000Z' }];
    const fired = { routineName: 'Close helper', receivedAt: new Date('2026-12-26T09:00:00Z') };
    const news = (sourceRoots: string[] | null) => from({ id: 'routine' }, { content: routineInstruction('Sum it up.', { ...fired, kind: 'event', changes, total: 1 }), sourceRoots });
    expect(newsHiddenBy(news([FINANCE]), [], member, SEES_NO_SOURCES, account(true))).toEqual({ sources: ['Finance'], dataSources: [] });
    expect(newsHiddenBy(news([FINANCE]), [], owner, SEES_NO_SOURCES, account(true))).toBeNull();
    expect(newsHiddenBy(news([GENERAL]), [GENERAL, FINANCE], member, SEES_NO_SOURCES, account(true))).toBeNull();
    expect(newsHiddenBy(news(null), [GENERAL, FINANCE], member, SEES_NO_SOURCES, account(true))).toEqual({ sources: ['Finance'], dataSources: [] });
    // The same words from a person are theirs, and a routine's own on any other trigger tell of no folder.
    expect(newsHiddenBy({ ...news(null), authorAgent: null }, [FINANCE], member, SEES_NO_SOURCES, account(true))).toBeNull();
    expect(newsHiddenBy(from({ id: 'routine' }, { content: routineInstruction('Sum it up.', { ...fired, kind: 'manual' }) }), [FINANCE], member, SEES_NO_SOURCES, account(true))).toBeNull();
  });

  it("hide with all a card's run had used, when they answer the card in its person's name", () => {
    const warehouse = { sourceId: 'larkspur', audienceId: 'finance', levelsId: 'l1' };
    const sources = (canSee: boolean) => ({ canSee: () => canSee, nameOf: () => 'Larkspur' });
    const answer = (sourceRoots: string[]) => from(null, { content: 'Publish (on q4-forecast)', sourceRoots, sourceUses: [useKey(warehouse)], pluginUses: [MAIL] });
    expect(newsHiddenBy(answer([FINANCE]), [], member, sources(false), account(false))).toEqual({ sources: ['Finance'], dataSources: ['Larkspur'], plugins: ['sales@acme.example'] });
    expect(newsHiddenBy(answer([GENERAL]), [], member, sources(false), account(true))).toEqual({ sources: [], dataSources: ['Larkspur'] });
    expect(newsHiddenBy(answer([FINANCE]), [], owner, sources(true), account(true))).toBeNull();
  });
});

describe('a run as a reader sees it', () => {
  const run = { summary: 'Q4 revenue was up 12%.', error: null, changedFiles: ['/General/notes.md', '/Finance/q4.md'], conflicts: ['/Finance/q3.md'] } as RunDto;

  it("hides the summary and error once the run used a folder they can't open, and the files there", () => {
    expect(runFor(run, [GENERAL, FINANCE], member)).toMatchObject({ summary: null, error: null, changedFiles: ['/General/notes.md'], conflicts: [] });
    expect(runFor(run, [GENERAL], member)).toMatchObject({ summary: 'Q4 revenue was up 12%.', changedFiles: ['/General/notes.md'] });
    expect(runFor(run, [GENERAL, FINANCE], owner)).toEqual(run);
  });
});

describe('a chat run’s events as a reader sees them', () => {
  it("counts the folders its workspace view touched as used from there on, as a step's", () => {
    // contracts/chat-sharing.md, "The workspace view": `view.roots`, stored and never sent.
    const before = event('message.completed', { messageId: 'm1', text: 'Looking around.' });
    const touched = event('view.roots', { roots: [FINANCE] });
    const after = event('message.completed', { messageId: 'm2', text: 'Finance has the Q4 forecast.' });
    const forMember = new RunEventsView(member, []);
    expect(forMember.view(before).data).toEqual({ messageId: 'm1', text: 'Looking around.' });
    expect(forMember.view(touched).data).toEqual({});
    expect(forMember.view(after).data).toEqual({ messageId: 'm2', hidden: true, sources: ['Finance'], dataSources: [] });
    const forOwner = new RunEventsView(owner, []);
    forOwner.view(touched);
    expect(forOwner.view(after).data).toEqual({ messageId: 'm2', text: 'Finance has the Q4 forecast.' });
  });

  it('counts what a recall returned as used from there on, and never sends it', () => {
    // contracts/memory.md, "Hidden parts": `recall.used`, stored and never sent.
    const recalled = event('recall.used', { roots: [FINANCE], chats: [] });
    const after = event('message.completed', { messageId: 'm2', text: 'Finance closes on the 3rd.' });
    const forMember = new RunEventsView(member, []);
    expect(forMember.view(recalled).data).toEqual({});
    expect(forMember.view(after).data).toEqual({ messageId: 'm2', hidden: true, sources: ['Finance'], dataSources: [] });
    const forOwner = new RunEventsView(owner, []);
    forOwner.view(recalled);
    expect(forOwner.view(after).data).toEqual({ messageId: 'm2', text: 'Finance closes on the 3rd.' });
  });

  it("hides what follows the words of a chat the reader can't read, until it is known that they can", () => {
    // contracts/memory.md, "Hidden parts"; contracts/agent-runs.md, "What a message is about".
    const told = event('recall.used', { roots: [], chats: ['c1'] });
    const after = event('message.completed', { messageId: 'm2', text: 'It says to ship on Friday.' });
    const post = event('post.created', { messageId: 'm3', source: 'post', text: 'Ship on Friday.', attachments: [], roots: [] });
    const view = new RunEventsView(member, []);
    expect(view.view(event('message.completed', { messageId: 'm1', text: 'Reading.' })).data).toEqual({ messageId: 'm1', text: 'Reading.' });
    expect(view.view(told).data).toEqual({});
    expect(view.chatsUsed()).toEqual(['c1']);
    // Nobody said which chats they can read: hidden.
    expect(view.view(after).data).toEqual({ messageId: 'm2', hidden: true, sources: [ANOTHER_CHAT], dataSources: [] });
    expect(view.view(post).data).toEqual({ messageId: 'm3', source: 'post', hidden: true, sources: [ANOTHER_CHAT], dataSources: [] });
    expect(view.contentHidden()).toBe(true);
    view.setReadableChats(new Set(['c2']));
    expect(view.view(after).data).toMatchObject({ hidden: true, sources: [ANOTHER_CHAT] });
    view.setReadableChats(new Set(['c1']));
    expect(view.view(after).data).toEqual({ messageId: 'm2', text: 'It says to ship on Friday.' });
    expect(view.contentHidden()).toBe(false);
    // A task run's readers: none of its parts are hidden for a chat it was given words of.
    view.setReadableChats('all');
    view.view(event('recall.used', { roots: [], chats: ['c9'] }));
    expect(view.view(after).data).toEqual({ messageId: 'm2', text: 'It says to ship on Friday.' });
    // With a folder too, both, in the order they were used; a chat is no folder of the run's.
    view.setReadableChats(new Set());
    view.view(event('recall.used', { roots: [FINANCE], chats: [] }));
    expect(view.view(after).data).toMatchObject({ hidden: true, sources: [ANOTHER_CHAT, 'Finance'] });
    expect(view.usedRoots()).toEqual([FINANCE]);
  });

  it('hides the cards that come after the words of such a chat too, and all that a run says that was given them at its start', () => {
    const card = (id: string) => event('approval.requested', { roots: [], approval: { id, tool: 'write_file', title: 'Save Friday.md', details: 'It says to ship on Friday.', input: { path: '/General/Friday.md' }, status: 'pending', requestedFor: 'u1' } });
    const title = (view: RunEventsView, id: string) => (view.view(card(id)).data.approval as { title?: string; hidden?: boolean }).title ?? 'hidden';
    const view = new RunEventsView(member, []);
    expect(title(view, 'a1')).toBe('Save Friday.md');
    view.view(event('recall.used', { roots: [], chats: ['c1'] }));
    expect(title(view, 'a2')).toBe('hidden');
    view.setReadableChats(new Set(['c1']));
    expect(title(view, 'a3')).toBe('Save Friday.md');
    // Told from its start, as a run that carries on one that was: everything it says and asks for.
    const moved = new RunEventsView(member, []);
    moved.useChats(['c1']);
    expect(title(moved, 'a4')).toBe('hidden');
    expect(moved.view(event('message.completed', { messageId: 'm1', text: 'On Friday.' })).data).toEqual({ messageId: 'm1', hidden: true, sources: [ANOTHER_CHAT], dataSources: [] });
  });

  it('counts the folders its workspace map showed as used from its start, and never sends them on', () => {
    // contracts/chat-sharing.md, "The workspace map": `run.started` carries the map's roots.
    const run = { id: 'r1', summary: null, error: null, changedFiles: [], conflicts: [] } as unknown as RunDto;
    const started = event('run.started', { run, roots: [GENERAL, FINANCE] });
    const answer = event('message.completed', { messageId: 'm1', text: 'Finance has the Q4 forecast.' });
    const forMember = new RunEventsView(member, []);
    expect(forMember.view(started).data).toEqual({ run });
    expect(forMember.view(answer).data).toEqual({ messageId: 'm1', hidden: true, sources: ['Finance'], dataSources: [] });
    expect(forMember.usedRoots()).toEqual([GENERAL, FINANCE]);
    const forOwner = new RunEventsView(owner, []);
    forOwner.view(started);
    expect(forOwner.view(answer).data).toEqual(answer.data);
    // A run started before maps were recorded used nothing at its start.
    const before = new RunEventsView(member, [GENERAL, FINANCE]);
    expect(before.view(event('run.started', { run })).data).toEqual({ run });
    expect(before.usedRoots()).toEqual([]);
  });

  it('counts what the run it carries on had used as used from its start, data sources and app accounts too, and never sends it on', () => {
    // contracts/chat-sharing.md, "Moved runs": a moved run is told what the one before it said and did.
    const run = { id: 'r1', summary: null, error: null, changedFiles: [], conflicts: [] } as unknown as RunDto;
    const answer = event('message.completed', { messageId: 'm1', text: 'Carrying on with the forecast.' });
    const said = (used: Record<string, unknown>, view: RunEventsView) => {
      expect(view.view(event('run.started', { run, ...used })).data).toEqual({ run });
      return view.view(answer).data;
    };
    const ledger = (seen: boolean) => ({ reader: { canSee: () => seen, nameOf: () => 'Ledger' }, personUses: [], calls: [] });
    const account = (usable: boolean) => ({ canUse: () => usable, nameOf: () => 'stripe@acme.example' });
    const sourceUses = [{ sourceId: 's-ledger', audienceId: null, levelsId: 'l-1' }];
    expect(said({ roots: [FINANCE] }, new RunEventsView(member, []))).toEqual({ messageId: 'm1', hidden: true, sources: ['Finance'], dataSources: [] });
    expect(said({ sourceUses }, new RunEventsView(member, [], ledger(false)))).toEqual({ messageId: 'm1', hidden: true, sources: [], dataSources: ['Ledger'] });
    expect(said({ pluginUses: ['acc-stripe'] }, new RunEventsView(member, [], ledger(true), account(false)))).toEqual({
      messageId: 'm1',
      hidden: true,
      sources: [],
      dataSources: [],
      plugins: ['stripe@acme.example'],
    });
    // In a task's run, someone's own account alone.
    expect(said({ pluginUses: ['acc-stripe'] }, new RunEventsView(OPENS_EVERY_FOLDER, [], SEES_EVERY_SOURCE, account(false)))).toMatchObject({ hidden: true, plugins: ['stripe@acme.example'] });
    // A reader who may see all of it reads it whole.
    expect(said({ roots: [FINANCE], sourceUses, pluginUses: ['acc-stripe'] }, new RunEventsView(owner, [], ledger(true), account(true)))).toEqual(answer.data);
  });

  it('counts the data sources behind what a message told it as used from there on, and never sends them on', () => {
    // contracts/chat-sharing.md, "Hidden parts": a card's answer tells the run it wakes what the card's run had used.
    const told = event('recall.used', { roots: [], sourceUses: [{ sourceId: 's-ledger', audienceId: null, levelsId: 'l-1' }], chats: [] });
    const said = (seq: number) => ({ ...event('message.completed', { messageId: `m${seq}`, text: 'The refund is out.' }), seq });
    const ledger = (seen: boolean) => ({ reader: { canSee: () => seen, nameOf: () => 'Ledger' }, personUses: [], calls: [] });
    const reads = (view: RunEventsView) => [said(1), { ...told, seq: 2 }, said(3)].map((one) => view.view(one).data);
    expect(reads(new RunEventsView(member, [], ledger(false)))).toEqual([said(1).data, {}, { messageId: 'm3', hidden: true, sources: [], dataSources: ['Ledger'] }]);
    expect(reads(new RunEventsView(member, [], ledger(true)))).toEqual([said(1).data, {}, said(3).data]);
  });

  it('hides steps that used a folder the reader can not open, and what the agent said after one', () => {
    const view = new RunEventsView(member, [GENERAL, FINANCE, DESIGN]);
    const shown = (e: StoredRunEvent) => view.view(e).data;

    expect(shown(event('message.delta', { text: 'Reading ' }))).toEqual({ text: 'Reading ' });
    // `roots` is the API's own and never reaches a client.
    expect(shown(event('step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read plan.md', roots: [GENERAL] }))).toEqual({
      stepId: 's1',
      tool: { name: 'read_file', server: 'otterflo' },
      title: 'Read plan.md',
    });
    expect(shown(event('step.finished', { stepId: 's1', status: 'ok', summary: 'Version 3' }))).toEqual({ stepId: 's1', status: 'ok', summary: 'Version 3' });
    expect(shown(event('message.completed', { messageId: 'm1', text: 'The plan is fine.' }))).toEqual({ messageId: 'm1', text: 'The plan is fine.' });

    const hiddenStep = shown(event('step.started', { stepId: 's2', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: [FINANCE] }));
    expect(hiddenStep).toEqual({ stepId: 's2', hidden: true, source: 'Finance' });
    expect(shown(event('step.finished', { stepId: 's2', status: 'ok', summary: 'Version 7' }))).toEqual({ stepId: 's2', status: 'ok', hidden: true, source: 'Finance' });
    // A later step in a folder the reader opens still shows...
    expect(shown(event('step.started', { stepId: 's3', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read brief.md', roots: [DESIGN] }))).toMatchObject({ title: 'Read brief.md' });
    // ...but the agent's words after the hidden step don't, nor its approval cards.
    expect(shown(event('message.delta', { text: 'Revenue was ' }))).toEqual({ hidden: true, sources: ['Finance'], dataSources: [] });
    expect(shown(event('message.completed', { messageId: 'm2', text: 'Revenue was up.' }))).toEqual({ messageId: 'm2', hidden: true, sources: ['Finance'], dataSources: [] });
    const card = shown(
      event('approval.requested', {
        approval: { id: 'a1', runId: 'r1', tool: 'write_file', title: 'Save summary.md', details: 'Otterflo wants to save /General/summary.md.', input: { path: '/General/summary.md', content: 'Revenue was up.' }, status: 'pending', requestedFor: { userId: 'u1', name: 'Alex Morgan' } },
        roots: [GENERAL],
      }),
    );
    expect(card).toEqual({ approval: { id: 'a1', runId: 'r1', status: 'pending', requestedFor: { userId: 'u1', name: 'Alex Morgan' }, hidden: true, sources: ['Finance'], dataSources: [] } });
    // How the card was answered and by whom shows, as the card's state does; what was said with the answer doesn't.
    const resolved = { approvalId: 'a1', status: 'denied', decision: 'deny', by: { userId: 'u1', name: 'Alex Morgan' }, message: 'Not that file.' };
    expect(shown(event('approval.resolved', resolved))).toEqual({ ...resolved, message: null, hidden: true });
    expect(
      shown(event('run.finished', { status: 'finished', summary: 'Revenue was up 12%.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: ['/General/summary.md', '/Finance/q4.md'], conflicts: [] })),
    ).toEqual({ status: 'finished', summary: null, usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: ['/General/summary.md'], conflicts: [], hidden: true, sources: ['Finance'], dataSources: [] });
    expect(view.usedRoots()).toEqual([GENERAL, FINANCE, DESIGN]);
  });

  it("says nothing of what a hidden card would give a routine (contracts/routines.md, \"A routine's own rules\")", () => {
    const approval = { id: 'a1', tool: 'update_routine', title: 'Raise the limits of “Payroll check”', input: { id: 'r1' }, status: 'pending', routine: { id: 'r1', raises: ['mode'] } };
    const card = event('approval.requested', { approval, roots: [FINANCE] });
    expect(new RunEventsView(member, []).view(card).data).toEqual({ approval: { id: 'a1', status: 'pending', hidden: true, sources: ['Finance'], dataSources: [] } });
    expect(new RunEventsView(owner, []).view(card).data).toEqual({ approval });
  });

  it("hides the agent's thinking and plan where its words would be, and a shown step's paths the reader can't open", () => {
    const view = new RunEventsView(member, [GENERAL, FINANCE, DESIGN]);
    const shown = (e: StoredRunEvent) => view.view(e).data;
    const plan = { entries: [{ content: 'Read the plan', status: 'in_progress' }] };

    // Before the run used anything hidden, both show as they are.
    expect(shown(event('thought.delta', { text: 'The plan first.' }))).toEqual({ text: 'The plan first.' });
    expect(shown(event('plan.updated', plan))).toEqual(plan);
    // A step the reader sees keeps the paths in folders they open, before and after it ends.
    const paths = ['/General/plan.md', '/Finance/q4.md', '/Design/brief.md'];
    expect(shown(event('step.started', { stepId: 's1', tool: { name: 'grep', server: 'sandbox' }, title: 'Search files', roots: [GENERAL, DESIGN], paths }))).toEqual({
      stepId: 's1',
      tool: { name: 'grep', server: 'sandbox' },
      title: 'Search files',
      paths: ['/General/plan.md', '/Design/brief.md'],
    });
    expect(shown(event('step.finished', { stepId: 's1', status: 'ok', summary: 'Done', paths }))).toEqual({
      stepId: 's1',
      status: 'ok',
      summary: 'Done',
      paths: ['/General/plan.md', '/Design/brief.md'],
    });
    // A hidden step names no paths at all.
    expect(shown(event('step.started', { stepId: 's2', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: [FINANCE], paths: ['/Finance/q4.md'] }))).toEqual({
      stepId: 's2',
      hidden: true,
      source: 'Finance',
    });
    expect(shown(event('step.finished', { stepId: 's2', status: 'ok', summary: 'Version 7', paths: ['/Finance/q4.md'] }))).toEqual({
      stepId: 's2',
      status: 'ok',
      hidden: true,
      source: 'Finance',
    });
    // After it, the thinking and the plan may carry what the agent read: hidden, with the folder's name.
    expect(shown(event('thought.delta', { text: 'Revenue was up 12%.' }))).toEqual({ hidden: true, sources: ['Finance'], dataSources: [] });
    expect(shown(event('plan.updated', { entries: [{ content: 'Explain the 12% rise', status: 'pending' }] }))).toEqual({
      hidden: true,
      sources: ['Finance'],
      dataSources: [],
    });
    // A reader who opens every folder sees them all.
    const all = new RunEventsView(owner, []);
    all.view(event('step.started', { stepId: 's2', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: [FINANCE], paths: ['/Finance/q4.md'] }));
    expect(all.view(event('thought.delta', { text: 'Revenue was up 12%.' })).data).toEqual({ text: 'Revenue was up 12%.' });
    expect(all.view(event('step.finished', { stepId: 's2', status: 'ok', summary: 'Version 7', paths: ['/Finance/q4.md'] })).data).toMatchObject({ paths: ['/Finance/q4.md'] });
  });

  it('shows everything to a reader who can open every folder the run used, without `roots`', () => {
    const view = new RunEventsView(owner, []);
    const step = event('step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: [FINANCE] });
    expect(view.view(step).data).toEqual(withoutRoots(step.data));
    expect(view.view(event('message.completed', { messageId: 'm1', text: 'Revenue was up.' })).data).toEqual({ messageId: 'm1', text: 'Revenue was up.' });
    expect(view.view(event('run.failed', { error: 'The model failed.', changedFiles: ['/Finance/q4.md'] })).data).toEqual({ error: 'The model failed.', changedFiles: ['/Finance/q4.md'] });
  });

  it('counts an event stored before sharing (no roots on record) as every folder its person can open', () => {
    const view = new RunEventsView(member, [GENERAL, FINANCE]);
    expect(view.view(event('step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read plan.md' })).data).toEqual({
      stepId: 's1',
      hidden: true,
      source: 'Finance',
    });
    expect(view.view(event('message.delta', { text: 'x' })).data).toEqual({ hidden: true, sources: ['Finance'], dataSources: [] });
  });

  it("hides a step whose place couldn't be told without naming a folder, and keeps it hidden", () => {
    // A read of a folder no team has: it counts as every folder Alex opens (fail closed), but used none of them.
    const read = { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read old.md', roots: [GENERAL, FINANCE], unplaced: true };
    const view = new RunEventsView(member, [GENERAL, FINANCE]);
    const shown = (e: StoredRunEvent) => view.view(e).data;
    expect(shown(event('step.started', read))).toEqual({ stepId: 's1', hidden: true, unplaced: true });
    expect(shown(event('step.finished', { stepId: 's1', status: 'error', summary: 'No such folder' }))).toEqual({ stepId: 's1', status: 'error', hidden: true, unplaced: true });
    expect(JSON.stringify(view.view(event('step.started', read)))).not.toContain('Finance');
    // What follows is hidden as after any step that counts as every folder.
    expect(shown(event('message.delta', { text: 'x' }))).toEqual({ hidden: true, sources: ['Finance'], dataSources: [] });

    // A reader who opens every folder sees the step as it is, without `unplaced` or `roots`.
    const open = new RunEventsView(owner, [GENERAL, FINANCE]);
    expect(open.view(event('step.started', read)).data).toEqual({ stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read old.md' });
    expect(withoutRoots({ approval: { id: 'a1' }, roots: [GENERAL], unplaced: true })).toEqual({ approval: { id: 'a1' } });

    // A step that works across folders (a search) still names one.
    const search = new RunEventsView(member, [GENERAL, FINANCE]);
    expect(search.view(event('step.started', { stepId: 's2', tool: { name: 'search_files', server: 'otterflo' }, title: 'Search', roots: [GENERAL, FINANCE] })).data).toEqual({
      stepId: 's2',
      hidden: true,
      source: 'Finance',
    });
  });

  it('applies a change of access at once, to every part after it', () => {
    const view = new RunEventsView(member, []);
    view.view(event('step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: [FINANCE] }));
    expect(view.view(event('message.delta', { text: 'a' })).data).toEqual({ hidden: true, sources: ['Finance'], dataSources: [] });
    view.setReader(readerFor(teams, { all: false, roots: new Set([GENERAL, FINANCE]) }));
    expect(view.view(event('message.delta', { text: 'b' })).data).toEqual({ text: 'b' });
    expect(view.view(event('step.finished', { stepId: 's1', status: 'ok', summary: 'Version 7' })).data).toEqual({ stepId: 's1', status: 'ok', summary: 'Version 7' });
  });
});

describe('My files in a shared chat (contracts/chat-sharing.md, "My files")', () => {
  const general: TeamRoot = { id: 't-g', name: 'General', key: 'GEN', rootId: 'r-general' };
  const alexFiles = '6d1b8f2c-3e4a-8b5c-9d6e-7f8091a2b3c4';
  const samFiles = '7e2c9a3d-4f5b-8c6d-ae7f-8091a2b3c4d5';
  const names = new Map([
    [alexFiles, 'Alex Morgan'],
    [samFiles, 'Sam Taylor'],
  ]);
  const owner = readerFor([general], { all: true, roots: new Set() });
  const alex = withMyFiles(owner, { own: alexFiles, names });
  const sam = withMyFiles(readerFor([general], { all: false, roots: new Set(['r-general']) }), { own: samFiles, names });

  it('opens only its own person\'s My files: opening every folder never opens one', () => {
    expect(owner.canOpen(alexFiles)).toBe(false);
    expect(owner.canOpen('r-general')).toBe(true);
    expect(alex.canOpen(alexFiles)).toBe(true);
    expect(alex.canOpen(samFiles)).toBe(false);
    expect(sam.canOpen(alexFiles)).toBe(false);
  });

  it("names someone else's My files by its person, never by its path", () => {
    expect(hiddenRoots(['r-general', alexFiles], sam)).toEqual([alexFiles]);
    expect(sam.nameOf(alexFiles)).toBe("Alex Morgan's files");
  });

  it('shows a file attached from My files to its author only', () => {
    const attachment = { nodeId: 'n-1', rootId: alexFiles, myFile: { name: 'notes.md', size: 12, mediaType: 'text/markdown' } };
    expect(attachmentFor(attachment, alex, true)).toEqual({ nodeId: 'n-1', myFile: attachment.myFile });
    expect(attachmentFor(attachment, sam, false)).toEqual({ hidden: true, name: "Alex Morgan's files" });
    // An owner of the workspace too.
    expect(attachmentFor(attachment, withMyFiles(owner, { own: null, names }), false)).toEqual({ hidden: true, name: "Alex Morgan's files" });
  });

  it('shows a file attached from what someone shared with its author to that author, and not to others', () => {
    const attachment = { nodeId: 'n-1', rootId: samFiles };
    expect(attachmentFor(attachment, alex, true)).toEqual({ nodeId: 'n-1' });
    // Someone else attached it: hidden from Alex, and from an owner of the workspace.
    for (const reader of [alex, withMyFiles(owner, { own: null, names })]) expect(attachmentFor(attachment, reader, false)).toEqual({ hidden: true, name: "Sam Taylor's files" });
  });

  it("keeps no step's words and no answer from a run's own person over what others shared with them from theirs", () => {
    const search = event('step.started', { stepId: 's2', tool: { name: 'grep', server: 'sandbox' }, title: 'Search files for "raise"', roots: ['r-general'] });
    const card = event('approval.requested', { approval: { id: 'a1', tool: 'write_file', title: 'Save summary.md' }, roots: ['r-general'] });
    const denied = event('approval.resolved', { approvalId: 'a1', status: 'denied', decision: 'deny', by: { userId: 'u1', name: 'Alex Morgan' }, message: 'Leave the raise out.' });
    const refused = event('step.finished', { stepId: 's2', status: 'denied', summary: 'Denied: Leave the raise out.' });
    /** The three after a step in `root`, as a reader gets them, of a run of their own or not. */
    const seen = (reader: Reader, ownRun: boolean, root: string) => {
      const view = new RunEventsView(reader, ['r-general'], undefined, undefined, ownRun);
      view.view(event('step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read pay-notes.md', roots: [root, alexFiles] }));
      const [title, , answer, why] = [search, card, denied, refused].map((each) => view.view(each).data);
      return [title!.title, answer!.message, why!.summary];
    };
    const [whole, plain] = [['Search files for "raise"', 'Leave the raise out.', 'Denied: Leave the raise out.'], ['Search files', null, 'Denied']];
    expect(seen(alex, true, samFiles)).toEqual(whole);
    // In someone else's run they are that person's, and a team's folder its person can't open any more keeps them from its person too.
    expect(seen(alex, false, samFiles)).toEqual(plain);
    expect(seen(sam, false, samFiles)).toEqual(plain);
    expect(seen(withMyFiles(readerFor([general], { all: false, roots: new Set(['r-general']) }), { own: alexFiles, names }), true, FINANCE)).toEqual(plain);
  });

  it("leaves a run's own person all it did with what others shared with them from theirs, and nobody else a word of it", () => {
    const run = { id: 'r1', summary: 'A raise of twelve.', error: null, changedFiles: ['/General/summary.md'], conflicts: [] } as unknown as RunDto;
    const did = [
      event('step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read raises.md', roots: [samFiles, alexFiles] }),
      event('step.finished', { stepId: 's1', status: 'ok', summary: 'Version 1' }),
      // A command counts as every folder it could reach.
      event('step.started', { stepId: 's2', tool: { name: 'bash', server: 'sandbox' }, title: 'Run grep raise', roots: ['r-general', alexFiles, samFiles], unplaced: true }),
      event('step.finished', { stepId: 's2', status: 'ok', summary: 'Exit 0' }),
      event('thought.delta', { text: 'A raise, then.' }),
      event('plan.updated', { entries: [{ content: 'Sum up the raise', status: 'pending' }] }),
      event('message.delta', { text: 'The raise' }),
      event('message.completed', { messageId: 'm1', text: 'The raise is twelve.' }),
      event('approval.requested', { approval: { id: 'a1', tool: 'write_file', title: 'Save raise.md' }, roots: ['r-general'] }),
      event('approval.resolved', { approvalId: 'a1', status: 'denied', decision: 'deny', by: { userId: 'u1', name: 'Alex Morgan' }, message: 'Leave the raise out.' }),
      event('post.created', { messageId: 'm2', source: 'post', text: 'The raise, in short.', attachments: [{ nodeId: 'n-1', rootId: samFiles }], roots: [samFiles] }),
      event('run.finished', { status: 'finished', summary: 'A raise of twelve.', changedFiles: ['/General/summary.md'], conflicts: [] }),
    ];
    const reads = (view: RunEventsView) => ({ events: did.map((each) => view.view(each).data), run: view.run(run) });
    const readsAs = (reader: Reader, ownRun: boolean) => reads(new RunEventsView(reader, ['r-general'], undefined, undefined, ownRun));
    const whole = { events: did.map(({ data }) => ({ ...withoutRoots(data), ...(data.attachments ? { attachments: [{ nodeId: 'n-1' }] } : {}) })), run };
    expect(readsAs(alex, true)).toEqual(whole);
    // Whoever shared it has left, so it isn't shared any more: on a stream that is open too.
    const later = withMyFiles(owner, { own: alexFiles, names: new Map([[alexFiles, 'Alex Morgan']]) });
    const open = new RunEventsView(alex, ['r-general'], undefined, undefined, true);
    open.setReader(later);
    for (const seen of [readsAs(later, true), reads(open)]) expect(seen).toEqual(whole);
    // Anyone else: whose file it is, an owner, and Alex himself were it someone else's run.
    for (const reader of [sam, withMyFiles(owner, { own: null, names }), alex]) {
      const seen = readsAs(reader, false);
      expect(seen.run).toEqual({ ...run, summary: null });
      expect(JSON.stringify(seen.events)).not.toMatch(/raise|twelve/iu);
    }
  });

  /** Alex, were he a member of General alone. */
  const alexInGeneral = withMyFiles(readerFor([general], { all: false, roots: new Set(['r-general']) }), { own: alexFiles, names });

  it("hides what a run's own person can't see for any other reason, as from anyone", () => {
    const said = event('message.completed', { messageId: 'm1', text: 'The raise is twelve.' });
    const ledger = { reader: { canSee: () => false, nameOf: () => 'Ledger' }, personUses: [], calls: [] };
    const account = { canUse: () => false, nameOf: () => 'pay@acme.example' };
    const after = (used: StoredRunEvent) => {
      const view = new RunEventsView(alexInGeneral, ['r-general'], ledger, account, true);
      view.view(used);
      return view.view(said).data;
    };
    const hidden = { messageId: 'm1', hidden: true, sources: [], dataSources: [] };
    // A team's folder they can't open any more, a data source, and an app account.
    expect(after(event('view.roots', { roots: [samFiles, FINANCE] }))).toEqual({ ...hidden, sources: [GONE_FOLDER] });
    expect(after(event('recall.used', { roots: [samFiles], sourceUses: [{ sourceId: 's-ledger', audienceId: null, levelsId: 'l-1' }], chats: [] }))).toEqual({ ...hidden, dataSources: ['Ledger'] });
    expect(after(event('plugin.used', { accounts: ['acc-pay'] }))).toEqual({ ...hidden, plugins: ['pay@acme.example'] });
    expect(after(event('view.roots', { roots: [samFiles] }))).toEqual(said.data);
  });

  it("takes an agent's message as a reader's own when a run of theirs said it, or it opened with the chats it quoted on record", () => {
    const said = { role: 'assistant', authorUserId: 'u-alex', runId: 'r1', sourceChats: [] };
    const opened = { role: 'assistant', authorUserId: 'u-alex', runId: null, sourceChats: ['c1'] };
    const hides = (message: typeof said | typeof opened, readerId = 'u-alex') => hiddenRoots([samFiles, FINANCE], readerOfMessage(message, alexInGeneral, readerId));
    for (const own of [said, opened]) {
      // A team's folder stays closed.
      expect(hides(own)).toEqual([FINANCE]);
      expect(hides(own, 'u-sam')).toEqual([samFiles, FINANCE]);
    }
    // An answer opened before the chats it quoted were kept with it.
    expect(hides({ ...opened, sourceChats: [] })).toEqual([samFiles, FINANCE]);
  });

  it("names the files a run read and changed in what only its person has to that person, and to nobody else", () => {
    const files = ['/Private/week.md', '/my files/old.md', '/Shared with you/menu.md', '/General/summary.md'];
    const step = { stepId: 's1', tool: { name: 'bash', server: 'sandbox' }, title: 'Run cat', roots: ['r-general'], paths: files };
    const restored = { tool: 'restore_version', text: 'Restored week.md to version 2', path: '/Private/week.md', undo: null };
    const names = (reader: Reader, ownRun: boolean) => {
      const view = new RunEventsView(reader, ['r-general'], undefined, undefined, ownRun);
      const seen = (type: string, data: Record<string, unknown>) => view.view(event(type, data)).data;
      const [started, finished] = [seen('step.started', step), seen('step.finished', { stepId: 's1', status: 'ok', summary: 'Exit 0', paths: files })];
      const [done, ended] = [seen('action.done', restored), seen('run.finished', { status: 'finished', summary: 'Done.', changedFiles: files, conflicts: files })];
      const run = view.run({ summary: 'Done.', error: null, changedFiles: files, conflicts: files } as unknown as RunDto);
      return { paths: [started.paths, finished.paths, ended.changedFiles, ended.conflicts, run.changedFiles, run.conflicts], done: done.text };
    };
    const all = (paths: string[]) => Array.from({ length: 6 }, () => paths);
    expect(names(alexInGeneral, true)).toEqual({ paths: all(files), done: restored.text });
    for (const reader of [alexInGeneral, sam, owner]) expect(names(reader, false)).toEqual({ paths: all(['/General/summary.md']), done: undefined });
    // A team that had one of those names before they were kept: its folder goes by who is in it.
    const taken = withMyFiles(readerFor([general, { id: 't-p', name: 'Private', key: 'PRI', rootId: FINANCE }], { all: false, roots: new Set(['r-general']) }), { own: alexFiles, names: new Map() });
    expect(names(taken, true)).toEqual({ paths: all(files.slice(1)), done: undefined });
  });
});

describe("a lead's helpers in its events", () => {
  const helper = (path: string, team: string) => ({ helper: 'FIN-3', task: { id: 'FIN-3', title: 'Q4 numbers', path, team }, state: 'finished' });

  it("show to readers who can open the helper's task, and as `{ hidden: true, team }` with nothing it brought back to the others", () => {
    const view = new RunEventsView(member, [GENERAL]);
    const finance = helper('/Finance/tasks/FIN-3 Q4 numbers.md', 'Finance');
    const design = helper('/Design/tasks/DES-4 Logo.md', 'Design');
    expect(view.view(event('helper.started', { helper: design })).data).toEqual({ helper: design });
    expect(view.view(event('helper.ended', { helper: finance, result: { status: 'finished', summary: 'Q4 is up 12%.' } })).data).toEqual({
      helper: { hidden: true, team: 'Finance' },
    });
    expect(view.view(event('run.woken', { reason: 'helpers', helpers: [design, finance], turn: 2 })).data).toEqual({
      reason: 'helpers',
      helpers: [design, { hidden: true, team: 'Finance' }],
      turn: 2,
    });
    expect(new RunEventsView(owner, [GENERAL]).view(event('helper.ended', { helper: finance, result: { status: 'finished' } })).data).toMatchObject({ result: { status: 'finished' } });
  });

  it("hide an ended helper's summary and files from a reader who sees its task but couldn't open what it used, as its report is", () => {
    // contracts/chat-sharing.md, "Hidden parts": `helper.ended` carries what the helper's runs used, as its report does, never sent on.
    const design = helper('/Design/tasks/DES-4 Logo.md', 'Design');
    const result = { status: 'finished', summary: 'Q4 is up 12%: the logo goes gold.', changedFiles: ['/Design/logo.svg', '/Finance/q4.md'], conflicts: ['/Design/old.svg'] };
    const ended = event('helper.ended', { helper: design, result, roots: [DESIGN, FINANCE], sourceUses: [], pluginUses: [] });
    const after = event('message.completed', { messageId: 'm4', text: 'The logo is done.' });
    // The member opens Design, so the row shows; not Finance, which its run read: nothing it brought back does.
    const forMember = new RunEventsView(member, []);
    expect(forMember.view(ended).data).toEqual({
      helper: design,
      result: { status: 'finished', summary: null, changedFiles: [], conflicts: [], hidden: true, sources: ['Finance'], dataSources: [] },
    });
    // It isn't the lead reading the result: what the lead says next hides by its own uses only.
    expect(forMember.view(after).data).toEqual(after.data);
    expect(forMember.usedRoots()).toEqual([]);
    // A reader who opens all of it sees it whole, without what the API recorded.
    expect(new RunEventsView(owner, []).view(ended).data).toEqual({ helper: design, result });
    // A data source it looked at more openly than the reader may see, or an account they couldn't use, hides it too, named.
    const looked = event('helper.ended', { helper: design, result, roots: [DESIGN], sourceUses: [{ sourceId: 's-ledger', audienceId: null, levelsId: 'l-1' }], pluginUses: ['acc-stripe'] });
    const ledgerHidden = { reader: { canSee: () => false, nameOf: () => 'Ledger' }, personUses: [], calls: [] };
    expect(new RunEventsView(owner, [], ledgerHidden).view(looked).data.result).toMatchObject({ summary: null, changedFiles: [], hidden: true, dataSources: ['Ledger'] });
    const noAccount = new RunEventsView(owner, [], { reader: { canSee: () => true, nameOf: () => 'Ledger' }, personUses: [], calls: [] }, { canUse: () => false, nameOf: () => 'stripe@acme.example' });
    expect(noAccount.view(looked).data.result).toMatchObject({ summary: null, hidden: true, plugins: ['stripe@acme.example'] });
    // One stored before its uses were recorded counts every folder its lead's person can open (fail closed).
    const before = event('helper.ended', { helper: design, result });
    expect(new RunEventsView(member, [GENERAL, FINANCE]).view(before).data.result).toMatchObject({ summary: null, changedFiles: [], hidden: true, sources: ['Finance'] });
    // Files in a folder the reader can't open are left out of what shows, as a run's are.
    const shown = event('helper.ended', { helper: design, result: { ...result, summary: 'Done.' }, roots: [DESIGN], sourceUses: [], pluginUses: [] });
    expect(new RunEventsView(member, []).view(shown).data).toEqual({ helper: design, result: { ...result, summary: 'Done.', changedFiles: ['/Design/logo.svg'] } });
  });

  it('count what the helpers used once the lead is woken with their results, and never send it on', () => {
    // contracts/chat-sharing.md, "Results of the agents a run started": the API records their uses on `run.woken`.
    const finance = helper('/Finance/tasks/FIN-3 Q4 numbers.md', 'Finance');
    const before = event('message.completed', { messageId: 'm1', text: 'Waiting for the numbers.' });
    const woken = event('run.woken', {
      reason: 'helpers',
      helpers: [finance],
      turn: 2,
      roots: [FINANCE],
      sourceUses: [{ sourceId: 's-ledger', audienceId: null, levelsId: 'l-1' }],
      pluginUses: ['acc-stripe'],
    });
    const after = event('message.completed', { messageId: 'm2', text: 'Q4 is up 12%.' });
    const forMember = new RunEventsView(member, []);
    expect(forMember.view(before).data).toEqual(before.data);
    expect(forMember.view(woken).data).toEqual({ reason: 'helpers', helpers: [{ hidden: true, team: 'Finance' }], turn: 2 });
    expect(forMember.view(after).data).toMatchObject({ messageId: 'm2', hidden: true, sources: ['Finance'] });
    expect(forMember.usedRoots()).toEqual([FINANCE]);
    // A reader who opens Finance, sees the source and can use the account sees it all, without what the API recorded.
    const ledgerSeen = { reader: { canSee: () => true, nameOf: () => 'Ledger' }, personUses: [], calls: [] };
    const forOwner = new RunEventsView(owner, [], ledgerSeen, { canUse: () => true, nameOf: () => 'Acme' });
    expect(forOwner.view(woken).data).toEqual({ reason: 'helpers', helpers: [finance], turn: 2 });
    expect(forOwner.view(after).data).toEqual(after.data);
    // An account the reader couldn't use hides what follows too, named.
    const noAccount = new RunEventsView(owner, [], ledgerSeen, { canUse: () => false, nameOf: () => 'stripe@acme.example' });
    noAccount.view(woken);
    expect(noAccount.view(after).data).toMatchObject({ messageId: 'm2', hidden: true, plugins: ['stripe@acme.example'] });
    // A wake stored before uses were recorded counts nothing.
    const plain = new RunEventsView(member, [GENERAL, FINANCE]);
    plain.view(event('run.woken', { reason: 'message', helpers: [], turn: 3 }));
    expect(plain.view(after).data).toEqual(after.data);
  });

  it('name who a lead waits for only to readers who can open their tasks, as their rows do', () => {
    const finance = helper('/Finance/tasks/FIN-3 Q4 numbers.md', 'Finance');
    const design = { ...helper('/Design/tasks/DES-4 Logo.md', 'Design'), helper: 'DES-4' };
    const waiting = event('run.waiting_helpers', { helpers: ['FIN-3', 'DES-4'], until: 'all', turn: 1 });
    const seen = (reader: Reader, before: StoredRunEvent[]) => {
      const view = new RunEventsView(reader, [GENERAL, FINANCE, DESIGN]);
      for (const each of before) view.view(each);
      return view.view(waiting).data;
    };
    const started = [event('helper.started', { helper: finance }), event('helper.started', { helper: design })];
    expect(seen(member, started)).toEqual({ helpers: ['DES-4'], until: 'all', turn: 1 });
    expect(seen(owner, started)).toEqual(waiting.data);
    // Its task moved since, into a folder the reader opens: the newest row says where it is.
    const moved = { ...finance, task: { ...finance.task, path: '/General/tasks/FIN-3 Q4 numbers.md', team: 'General' } };
    expect(seen(member, [...started, event('helper.updated', { helper: moved })])).toEqual(waiting.data);
    expect(seen(member, [event('run.woken', { reason: 'helpers', helpers: [moved, design], turn: 2 })])).toEqual(waiting.data);
    // One no event of the run placed is left out, but not for a reader who opens every folder its person can.
    expect(seen(member, [started[1]!])).toEqual({ helpers: ['DES-4'], until: 'all', turn: 1 });
    expect(seen(owner, [])).toEqual(waiting.data);
    // Whoever sees a task's run sees them all.
    expect(seen(OPENS_EVERY_FOLDER, [])).toEqual(waiting.data);
  });

  it('keep the prompt of a later turn, which tells of them, for readers who can open their tasks and all the run used', () => {
    const finance = helper('/Finance/tasks/FIN-3 Q4 numbers.md', 'Finance');
    const design = { ...helper('/Design/tasks/DES-4 Logo.md', 'Design'), helper: 'DES-4' };
    const reads = (reader: Reader, ...before: StoredRunEvent[]) => {
      const view = new RunEventsView(reader, [GENERAL, FINANCE, DESIGN]);
      for (const each of before) view.view(each);
      return view.readsPrompts();
    };
    const [inFinance, inDesign] = [event('helper.started', { helper: finance }), event('helper.started', { helper: design })];
    expect([reads(member), reads(member, inDesign), reads(member, inDesign, inFinance), reads(owner, inDesign, inFinance)]).toEqual([true, true, false, true]);
    // What an agent used comes with its news, wherever its task is.
    const news = event('run.woken', { reason: 'helpers', helpers: [design], turn: 2, roots: [FINANCE] });
    expect([reads(member, inDesign, news), reads(owner, inDesign, news)]).toEqual([false, true]);
    // Whoever sees a task's run reads it whole.
    expect(reads(OPENS_EVERY_FOLDER, inDesign, inFinance)).toBe(true);
  });

  it("hide a step that read a helper's result, and what follows, from a reader who couldn't open what the helper used", () => {
    const tool = { name: 'get_helper_result', server: 'otterflo' };
    const read = event('step.started', { stepId: 's1', tool, title: 'Read FIN-3', roots: [FINANCE], pluginUses: ['acc-stripe'] });
    const after = event('message.completed', { messageId: 'm3', text: 'FIN-3 says Q4 is up 12%.' });
    const forMember = new RunEventsView(member, []);
    expect(forMember.view(read).data).toEqual({ stepId: 's1', hidden: true, source: 'Finance' });
    expect(forMember.view(after).data).toMatchObject({ messageId: 'm3', hidden: true, sources: ['Finance'] });
    const forOwner = new RunEventsView(owner, [], undefined, { canUse: () => false, nameOf: () => 'stripe@acme.example' });
    expect(forOwner.view(read).data).toEqual({ stepId: 's1', hidden: true, plugin: 'stripe@acme.example' });
    expect(forOwner.view(after).data).toMatchObject({ hidden: true, plugins: ['stripe@acme.example'] });
    const everyone = new RunEventsView(owner, [], undefined, { canUse: () => true, nameOf: () => 'stripe@acme.example' });
    expect(everyone.view(read).data).toEqual({ stepId: 's1', tool, title: 'Read FIN-3' });
    expect(everyone.view(after).data).toEqual(after.data);
  });
});

describe('the files a run says it saved', () => {
  const usage = { inputTokens: 10, outputTokens: 2, costCents: 1 };
  const parked = event('run.parked', { turn: 1, usage, changedFiles: ['/General/plan.md', '/Finance/q4.md'], conflicts: ['/Finance/q3.md'] });

  it('name only those in folders the reader can open, when it parks as when it ends', () => {
    const view = new RunEventsView(member, []);
    expect(view.view(parked).data).toEqual({ turn: 1, usage, changedFiles: ['/General/plan.md'], conflicts: [] });
    const finished = event('run.finished', { status: 'finished', summary: 'Done.', usage, changedFiles: ['/General/plan.md', '/Finance/q4.md'], conflicts: ['/Finance/q3.md'] });
    expect(view.view(finished).data).toMatchObject({ changedFiles: ['/General/plan.md'], conflicts: [] });
    // A reader who opens every folder gets both whole.
    expect(new RunEventsView(owner, []).view(parked).data).toEqual(parked.data);
    // The stored event stays as it is: every reader's view starts from the same one.
    expect(parked.data.changedFiles).toEqual(['/General/plan.md', '/Finance/q4.md']);
  });

  it("stay whole in a task's run: whoever sees one opens its team's folder", () => {
    expect(new RunEventsView(OPENS_EVERY_FOLDER, [], SEES_EVERY_SOURCE).view(parked).data).toEqual(parked.data);
  });
});

describe('the branches a run says it pushed as it was moved', () => {
  const finished = event('run.finished', {
    status: 'stopped',
    summary: 'Stopped.',
    usage: { inputTokens: 10, outputTokens: 2, costCents: 1 },
    changedFiles: [],
    conflicts: [],
    pushed: [{ mountId: 'm1', branch: 'otterflo/q4-forecast', sha: 'c'.repeat(40) }],
    unpushed: [{ mountId: 'm2', branch: 'otterflo/q4-forecast', reason: 'The push failed: acme/ledger refused it' }],
  });
  const seen = (reader: Reader, personRoots: string[]) => new RunEventsView(reader, personRoots).view(finished).data;

  it("are named only to a reader who opens every folder its person can: they don't say which folder their repo is in", () => {
    const unnamed = { ...finished.data, pushed: [], unpushed: [] };
    expect(seen(member, [GENERAL, FINANCE])).toEqual(unnamed);
    // Nobody knows what its person, who left, could open.
    expect(seen(member, [])).toEqual(unnamed);
    expect(seen(member, [GENERAL, DESIGN])).toEqual(finished.data);
    for (const reader of [owner, OPENS_EVERY_FOLDER]) expect(seen(reader, [])).toEqual(finished.data);
  });

  it('are nothing a run that ended where it started says anything about', () => {
    const { pushed: _pushed, unpushed: _unpushed, ...rest } = finished.data;
    expect(new RunEventsView(member, [GENERAL, FINANCE]).view(event('run.finished', rest)).data).toEqual(rest);
  });
});

describe('a step shown after something hidden from its reader', () => {
  const sandbox = (name: string) => ({ name, server: 'sandbox' });
  const otterflo = (name: string) => ({ name, server: 'otterflo' });
  const read = event('step.started', { stepId: 'f1', tool: otterflo('read_file'), title: 'Read q4-forecast.md', roots: [FINANCE] });
  const started = (tool: { name: string; server: string }, title: string) => event('step.started', { stepId: 's1', tool, title, roots: [GENERAL], paths: ['/General'] });
  const ended = (status: string, summary: string) => event('step.finished', { stepId: 's1', status, summary });
  const after = (reader: Reader, each: StoredRunEvent) => {
    const view = new RunEventsView(reader, [GENERAL, FINANCE]);
    view.view(read);
    return view.view(each).data;
  };

  it("keeps its title, without the agent's own words in it: what it searches for, what it calls a new task", () => {
    const titles: Array<[{ name: string; server: string }, string, string]> = [
      [sandbox('grep'), 'Search files for "q4-forecast"', 'Search files'],
      [sandbox('glob'), 'Find files matching **/q4-forecast*', 'Find files'],
      [sandbox('glob'), 'Find files "**/q4-forecast*"', 'Find files'],
      // Some agents word their searches themselves.
      [sandbox('grep'), 'Search q4-forecast in General', 'Search files'],
      [sandbox('glob'), 'Find `**/q4-forecast*`', 'Find files'],
      [otterflo('create_task'), 'Create task "Q4 is up 12%"', 'Create task'],
      [otterflo('list_tasks'), 'List tasks "q4-forecast"', 'List tasks'],
      [otterflo('find_plugin_apis'), 'Find plugin apis "mail the q4-forecast"', 'Find plugin apis'],
      // What names only the tool and a file they can open stays as it is.
      [otterflo('read_file'), 'Read /General/The "big" plan.md', 'Read /General/The "big" plan.md'],
      [otterflo('update_task'), 'Update task GEN-4', 'Update task GEN-4'],
      [sandbox('glob'), 'List General', 'List General'],
    ];
    for (const [tool, title, shown] of titles) {
      const step = started(tool, title);
      expect(after(member, step), title).toEqual({ stepId: 's1', tool, title: shown, paths: ['/General'] });
      expect(after(owner, step), title).toEqual(withoutRoots(step.data));
      // Before the run used anything hidden, its words are what every reader has seen.
      expect(new RunEventsView(member, []).view(step).data, title).toEqual(withoutRoots(step.data));
    }
  });

  it("says that it failed or was refused, and not why: a no's reason is in its words too", () => {
    const refused = ended('denied', 'Denied: Leave the Q4 forecast out.');
    const failed = ended('error', 'No project "Q4 forecast" in General.');
    const saved = ended('ok', 'Saved version 3');
    expect(after(member, refused)).toEqual({ stepId: 's1', status: 'denied', summary: 'Denied' });
    expect(after(member, ended('denied', 'Denied'))).toEqual({ stepId: 's1', status: 'denied', summary: 'Denied' });
    expect(after(member, failed)).toEqual({ stepId: 's1', status: 'error', summary: 'Failed' });
    expect(after(member, saved)).toEqual(saved.data);
    for (const each of [refused, failed, saved]) {
      expect(after(owner, each)).toEqual(each.data);
      expect(new RunEventsView(member, []).view(each).data).toEqual(each.data);
    }
  });

  it('of the agents a run starts says why it failed only to who opens every folder its person can', () => {
    const start = event('step.started', { stepId: 's1', tool: otterflo('start_helpers'), title: 'Start helpers', roots: [] });
    const failed = ended('error', "/Finance/forecast is FIN-3's until it ends. Give this helper another scope.");
    const seen = (reader: Reader) => {
      const view = new RunEventsView(reader, [GENERAL, FINANCE]);
      expect(view.view(start).data).toEqual(withoutRoots(start.data));
      return view.view(failed).data;
    };
    expect(seen(member)).toEqual({ stepId: 's1', status: 'error', summary: 'Failed' });
    expect(seen(owner)).toEqual(failed.data);
    expect(seen(OPENS_EVERY_FOLDER)).toEqual(failed.data);
  });
});

describe('an approval card hidden from its reader', () => {
  const read = event('step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: [FINANCE] });
  const kept = {
    id: 'a1',
    runId: 'r1',
    requestedFor: { userId: 'u1', name: 'Alex Morgan' },
    createdAt: '2026-12-01T10:00:00.000Z',
    status: 'pending',
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: '2026-12-01T10:05:00.000Z',
    run: { kind: 'chat', chatId: 'c1', taskId: null, agent: { id: 'otterflo', name: 'Otterflo' }, permissionMode: null },
    agent: null,
    lead: null,
  };
  const card = event('approval.requested', {
    approval: {
      ...kept,
      tool: 'ask_to_merge',
      title: 'Merge acme/ledger #12?',
      details: 'Close Q4 is ready.',
      input: { repo: 'acme/ledger', number: 12 },
      plugin: { account: 'finance@acme.example' },
      start: { helpers: [{ title: 'Q4 forecast', team: 'Finance' }], words: 'Start 1 subagent' },
      pullRequest: { repo: 'acme/ledger', number: 12, title: 'Close Q4' },
      plan: { summary: 'Close Q4', steps: ['Read /Finance/q4.md'] },
    },
    roots: [GENERAL],
  });

  it('says whom it waits for and its state, and nothing of what it asks, whatever kind of card it is', () => {
    const forMember = new RunEventsView(member, []);
    forMember.view(read);
    expect(forMember.view(card).data).toEqual({ approval: { ...kept, start: null, pullRequest: null, hidden: true, sources: ['Finance'], dataSources: [] } });
    const forOwner = new RunEventsView(owner, []);
    forOwner.view(read);
    expect(forOwner.view(card).data).toEqual(withoutRoots(card.data));
  });

  it('leaves out a field nobody said may show', () => {
    const newer = event('approval.requested', { ...card.data, approval: { ...(card.data.approval as Record<string, unknown>), files: ['/Finance/q4.md'] } });
    const forMember = new RunEventsView(member, []);
    forMember.view(read);
    expect(forMember.view(newer).data).toEqual({ approval: { ...kept, start: null, pullRequest: null, hidden: true, sources: ['Finance'], dataSources: [] } });
  });
});

describe('an approval card about the agents a run starts', () => {
  const asked = { id: 'a1', status: 'pending', requestedFor: { userId: 'u1', name: 'Alex Morgan' } };
  const people = [GENERAL, FINANCE];
  const start = (team: string) =>
    event('approval.requested', {
      approval: { ...asked, tool: 'start_helpers', title: 'Start 2 subagents?', details: 'Up to $2.00', input: { helpers: [] }, start: { helpers: [{ title: 'Meeting notes', team: 'General' }, { title: 'Q4 forecast', team }] } },
      roots: [],
    });
  const message = event('approval.requested', {
    approval: { ...asked, tool: 'message_helper', title: 'Start a follow-up run on FIN-3?', details: 'Otterflo runs again on FIN-3 "Q4 numbers" with the message.', input: { helper: 'fin-3', text: 'Add October.' }, start: null },
    roots: [],
  });
  const row = event('helper.started', { helper: { helper: 'FIN-3', task: { id: 'FIN-3', title: 'Q4 numbers', path: '/Finance/tasks/FIN-3 Q4 numbers.md', team: 'Finance' }, state: 'finished' } });
  const hidden = (folder: string) => ({ approval: { ...asked, start: null, hidden: true, sources: [folder], dataSources: [] } });

  it("is hidden from a reader who can't open the folder their tasks are in, as their rows are, whatever the run used", () => {
    expect(new RunEventsView(member, people).view(start('Finance')).data).toEqual(hidden('Finance'));
    expect(new RunEventsView(member, people).view(start('Design')).data).toEqual(withoutRoots(start('Design').data));
    const forMember = new RunEventsView(member, people);
    forMember.view(row);
    expect(forMember.view(message).data).toEqual(hidden('Finance'));
    // What was said with its answer is hidden with it.
    const denied = event('approval.resolved', { approvalId: 'a1', status: 'denied', decision: 'deny', by: asked.requestedFor, message: 'Not the Q4 forecast.' });
    expect(forMember.view(denied).data).toEqual({ ...denied.data, message: null, hidden: true });
    // The run read nothing there: what it says next isn't hidden by it.
    const next = event('message.completed', { messageId: 'm1', text: 'I will do it myself.' });
    expect(forMember.view(next).data).toEqual(next.data);
    for (const reader of [owner, OPENS_EVERY_FOLDER]) {
      const whole = new RunEventsView(reader, people);
      whole.view(row);
      for (const each of [start('Finance'), message, denied]) expect(whole.view(each).data).toEqual(withoutRoots(each.data));
    }
  });

  it("about one whose folder can't be told is whole only to a reader who opens every folder its person can", () => {
    // Its team was renamed since, or this view never saw the agent's row.
    expect(new RunEventsView(member, people).view(start('Accounting')).data).toEqual(hidden(GONE_FOLDER));
    expect(new RunEventsView(member, people).view(message).data).toEqual(hidden(GONE_FOLDER));
    for (const each of [start('Accounting'), message]) {
      expect(new RunEventsView(member, [GENERAL, DESIGN]).view(each).data).toEqual(withoutRoots(each.data));
      expect(new RunEventsView(owner, people).view(each).data).toEqual(withoutRoots(each.data));
    }
  });
});

describe('the answer to an approval card', () => {
  const by = { userId: 'u1', name: 'Alex Morgan' };
  const read = event('step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: [FINANCE] });
  const card = event('approval.requested', { approval: { id: 'a1', tool: 'write_file', title: 'Save summary.md', status: 'pending' }, roots: [GENERAL] });
  const denied = event('approval.resolved', { approvalId: 'a1', status: 'denied', decision: 'deny', by, message: 'Leave the Q4 forecast out.' });
  const hidden = { approvalId: 'a1', status: 'denied', decision: 'deny', by, message: null, hidden: true };
  const last = (view: RunEventsView, ...events: StoredRunEvent[]) => events.map((each) => view.view(each).data).at(-1);

  it('says nothing of what was said to a reader the card was hidden from, not even that something was', () => {
    expect(last(new RunEventsView(member, []), read, card, denied)).toEqual(hidden);
    const silent = event('approval.resolved', { ...denied.data, message: null });
    expect(last(new RunEventsView(member, []), read, card, silent)).toEqual(hidden);
    // A plan card's answer says what the card was.
    const plan = event('approval.resolved', { ...denied.data, planAnswer: 'changed' });
    expect(last(new RunEventsView(member, []), read, card, plan)).toEqual(hidden);
    for (const each of [denied, silent, plan]) expect(last(new RunEventsView(owner, []), read, card, each)).toEqual(each.data);
  });

  it("shows as the card did, whatever the run used after it, and by the reader's access now", () => {
    // The card came before the run read Finance: its reader saw what was asked, and sees the answer.
    expect(last(new RunEventsView(member, []), card, read, denied)).toEqual(denied.data);
    // Someone who joined Finance since reads both; someone who left it reads neither.
    const casey = { all: false, roots: new Set([GENERAL, FINANCE]) };
    const joined = new RunEventsView(member, []);
    last(joined, read, card);
    joined.setReader(readerFor(teams, casey));
    expect(joined.view(denied).data).toEqual(denied.data);
    const left = new RunEventsView(readerFor(teams, casey), []);
    last(left, read, card);
    left.setReader(member);
    expect(left.view(denied).data).toEqual(hidden);
  });

  it("is hidden with a card for a write to an app account the reader couldn't use, in a task's run too", () => {
    const write = event('approval.requested', { approval: { id: 'a1', tool: 'call_plugin_tool', title: 'Send an email' }, roots: [], pluginUses: ['acc-gmail'] });
    const account = (canUse: boolean) => ({ canUse: () => canUse, nameOf: () => 'alex@acme.example' });
    const view = (canUse: boolean) => new RunEventsView(OPENS_EVERY_FOLDER, [], SEES_EVERY_SOURCE, account(canUse));
    expect(last(view(false), write, denied)).toEqual(hidden);
    expect(last(view(true), write, denied)).toEqual(denied.data);
    expect(last(view(false), card, denied)).toEqual(denied.data);
  });

  it("to a card this view never saw is hidden once anything the run used is", () => {
    expect(last(new RunEventsView(member, []), read, denied)).toEqual(hidden);
    expect(last(new RunEventsView(member, []), denied)).toEqual(denied.data);
  });
});

describe('what an agent writes to one it started, in the run of the one it started', () => {
  const said = event('run.follow_up', { from: { runId: 'r0', agent: { id: 'otterflo', name: 'Otterflo' } }, text: 'The invoice from Acme is missing.', mode: 'queue' });
  const picked = event('plugin.used', { accounts: ['acc-gmail'] });
  const account = (canUse: boolean) => ({ canUse: () => canUse, nameOf: () => 'alex@acme.example' });
  const seen = (canUse: boolean, ...before: StoredRunEvent[]) => {
    const view = new RunEventsView(OPENS_EVERY_FOLDER, [], SEES_EVERY_SOURCE, account(canUse));
    for (const each of before) view.view(each);
    return view.view(said).data;
  };

  it("is an agent's words: hidden once the run used an app account the reader couldn't use, with whom it is from", () => {
    expect(seen(false, picked)).toEqual({ from: said.data.from, mode: 'queue', hidden: true, sources: [], dataSources: [], plugins: ['alex@acme.example'] });
    expect(seen(true, picked)).toEqual(said.data);
    expect(seen(false)).toEqual(said.data);
  });
});

describe("a run's notice about repos it didn't get", () => {
  const link = 'plugins_github';
  const text = "No checkout of acme/ledger in this run: it isn't shared with the GitHub app any more. An owner or admin can share it again on GitHub.";
  const notice = { kind: 'repos', reason: 'repos_removed', text, link };
  const unnamed = { ...notice, text: "No checkout of some repos in this run: they aren't shared with the GitHub app any more. An owner or admin can share them again on GitHub." };

  it("names them only to a reader who can open their folders, and never sends the folders' ids on", () => {
    const stored = event('run.notice', { ...notice, roots: [FINANCE] });
    expect(new RunEventsView(member, [GENERAL, FINANCE]).view(stored).data).toEqual(unnamed);
    expect(new RunEventsView(owner, [GENERAL, FINANCE]).view(stored).data).toEqual(notice);
    // One about a repo in a folder the reader opens is theirs to read, whatever else its person can open.
    const design = event('run.notice', { ...notice, roots: [DESIGN] });
    expect(new RunEventsView(member, [GENERAL, FINANCE, DESIGN]).view(design).data).toEqual(notice);
    // Whoever sees a task's run opens the folder its repos are in.
    expect(new RunEventsView(OPENS_EVERY_FOLDER, []).view(event('run.notice', notice)).data).toEqual(notice);
  });

  it('stored without their folders, names them only to a reader who opens every folder its person can', () => {
    const stored = event('run.notice', notice);
    expect(new RunEventsView(member, [GENERAL, FINANCE]).view(stored).data).toEqual(unnamed);
    expect(new RunEventsView(member, [GENERAL, DESIGN]).view(stored).data).toEqual(notice);
    expect(new RunEventsView(owner, [GENERAL, FINANCE]).view(stored).data).toEqual(notice);
    // Its person left the workspace, so what they could open isn't known: only someone who opens every folder reads the names.
    expect(new RunEventsView(member, []).view(stored).data).toEqual(unnamed);
    expect(new RunEventsView(owner, []).view(stored).data).toEqual(notice);
  });

  it('of a kind this version knows nothing about, says only that something is hidden', () => {
    const other = event('run.notice', { kind: 'files', reason: 'too_large', text: 'q4-forecast.xlsx is too large.', roots: [FINANCE] });
    expect(new RunEventsView(member, []).view(other).data).toEqual({ hidden: true });
    expect(new RunEventsView(owner, []).view(other).data).toEqual({ kind: 'files', reason: 'too_large', text: 'q4-forecast.xlsx is too large.' });
  });
});

describe('every type of event says how its readers get it', () => {
  const read = event('step.started', { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4-forecast.md', roots: [FINANCE] });
  const by = { userId: 'u1', name: 'Alex Morgan' };
  const usage = { inputTokens: 10, outputTokens: 2, costCents: 1 };
  const [mini, cloud] = [{ where: 'mac:m1', name: "Alex's Mac mini" }, { where: 'cloud', name: 'Otterflo cloud' }];
  const [words, file] = ['The Q4 forecast is up.', '/Finance/q4-forecast.md'];
  const files = { changedFiles: [file], conflicts: [file] };
  const helper = { helper: 'FIN-3', task: { id: 'FIN-3', title: 'Q4 forecast', path: '/Finance/tasks/FIN-3 Q4 forecast.md', team: 'Finance' }, state: 'running' };
  const branch = { mountId: 'm1', branch: 'otterflo/q4-forecast' };
  /** One of each type, with everything the API stores in it, from a run that works in Finance. */
  const stored: Record<RunEventType, Record<string, unknown>> = {
    'run.started': { run: { id: 'r1', summary: words, error: words, ...files }, workspaceView: true, turn: 2, roots: [FINANCE] },
    'message.delta': { text: words },
    'message.completed': { messageId: 'c1', text: words },
    'thought.delta': { text: words },
    'plan.updated': { entries: [{ content: words, status: 'pending' }] },
    'step.started': { stepId: 's2', tool: { name: 'write_file', server: 'otterflo' }, title: 'Save q4-forecast.md', paths: [file], roots: [FINANCE] },
    'step.finished': { stepId: 's1', status: 'ok', summary: words, paths: [file] },
    'model.routed': { model: { provider: 'anthropic', id: 'claude-opus-5-5' }, thinking: 'high' },
    'approval.requested': { approval: { id: 'a1', tool: 'write_file', title: 'Save q4-forecast.md', details: words, input: { path: file }, status: 'pending' }, roots: [FINANCE] },
    'approval.resolved': { approvalId: 'a1', status: 'denied', decision: 'deny', by, message: words, planAnswer: 'changed' },
    'post.created': { messageId: 'c2', text: words, attachments: [{ nodeId: 'n1', rootId: FINANCE }], source: 'post', roots: [FINANCE] },
    'action.done': { tool: 'create_task', text: 'Created FIN-3 Q4 forecast', path: '/Finance/tasks/FIN-3 Q4 forecast.md', undo: { kind: 'delete', nodeId: '00000000-0000-4000-8000-0000000000a2' } },
    'view.roots': { roots: [FINANCE] },
    'plugin.used': { accounts: ['acc-forecast'] },
    'recall.used': { roots: [FINANCE], chats: [] },
    'run.finished': { status: 'stopped', summary: words, usage, ...files, pushed: [{ ...branch, sha: 'c'.repeat(40) }], unpushed: [{ ...branch, reason: words }] },
    'run.failed': { error: words, summary: words, usage, ...files },
    'run.stopped': { by, reason: 'moved', movedTo: mini },
    'run.rerouted': { from: mini, to: { ...cloud, kind: 'cloud', billing: { model: 'keys', compute: 'included' } }, reason: 'asleep', billingChanged: true, allowedBy: 'person', at: '2026-12-01T10:00:00.000Z' },
    'run.waiting': { for: mini, since: '2026-12-01T10:00:00.000Z', reason: 'asleep', offers: [{ ...cloud, billing: { model: 'keys', compute: 'included' }, costs: true }] },
    'run.notice': { kind: 'repos', reason: 'repos_removed', text: 'No checkout of acme/q4-forecast in this run.', link: 'plugins_github', roots: [FINANCE] },
    'helper.started': { helper },
    'helper.updated': { helper },
    'helper.ended': { helper, result: { status: 'finished', summary: words, ...files }, roots: [FINANCE], sourceUses: [], pluginUses: [] },
    'run.waiting_helpers': { helpers: ['FIN-3'], until: 'all', turn: 1 },
    'run.woken': { reason: 'helpers', helpers: [helper], turn: 2, roots: [FINANCE] },
    'run.follow_up': { from: { runId: 'r0', agent: { id: 'otterflo', name: 'Otterflo' } }, text: words, mode: 'queue' },
    'run.plan_approved': { mode: 'accept_edits', permissionMode: 'ask', by },
    'run.parked': { turn: 1, usage, ...files },
    'message.queued': { messageId: 'q1', delivery: 'follow_up', text: 'Fix the failing check of acme/q4-forecast and push.', author: by, roots: [FINANCE] },
    'message.delivered': { messageId: 'q1', delivery: 'follow_up', via: 'prompt', text: 'Fix the failing check of acme/q4-forecast and push.', author: by, roots: [FINANCE] },
    'message.removed': { messageId: 'q1' },
    'git.changes': { turn: 1, mountId: 'm1', repo: 'acme/q4-forecast', path: '/Finance/q4-forecast', branch: branch.branch, baseBranch: 'main', stats: {}, files: [{ path: 'q4-forecast.md' }], moreFiles: 0 },
  };
  /** Each type as a reader gets it after the run read a file in Finance. */
  const seen = (reader: Reader, type: RunEventType) => {
    const view = new RunEventsView(reader, [GENERAL, FINANCE], SEES_EVERY_SOURCE, { canUse: () => reader === owner, nameOf: () => 'finance@acme.example' });
    view.view(read);
    return view.view(event(type, stored[type])).data;
  };

  it('worked out for this reader: nothing of a folder they can not open', () => {
    for (const type of RUN_EVENT_TYPES.filter((each) => EVENTS_FOR_READERS[each] === 'worked out')) {
      expect(JSON.stringify(stored[type]), type).toMatch(/forecast|FIN-3|0000a2/iu);
      expect(JSON.stringify(seen(member, type)), type).not.toMatch(/forecast|FIN-3|0000a2/iu);
    }
  });

  it('or as it is, with a reason, where it names nothing a folder, a data source or an app account hides', () => {
    const asTheyAre = RUN_EVENT_TYPES.filter((type) => EVENTS_FOR_READERS[type] !== 'worked out');
    expect(asTheyAre).toEqual(['model.routed', 'run.stopped', 'run.rerouted', 'run.waiting', 'run.plan_approved', 'message.removed']);
    for (const type of asTheyAre) {
      expect(EVENTS_FOR_READERS[type], type).toEqual({ asItIs: expect.stringMatching(/\w{3}/u) });
      expect(seen(member, type), type).toEqual(stored[type]);
    }
  });

  it('and whole for a reader who opens every folder, but for what the API keeps to itself', () => {
    for (const type of RUN_EVENT_TYPES) {
      const post = type === 'post.created' ? { attachments: [{ nodeId: 'n1' }] } : {};
      expect(seen(owner, type), type).toEqual(INTERNAL_EVENT_TYPES.includes(type) ? {} : { ...withoutRoots(stored[type]), ...post });
    }
  });

  it("keeps a message sent to a run at work whole when a person wrote it, and one line of it when Otterflo did, about a repo", () => {
    const own = { messageId: 'q1', delivery: 'steer', text: 'Leave the forecast out.', author: by };
    const line = { text: 'A message about something hidden from you', hidden: true, sources: ['Finance'], dataSources: [] };
    for (const type of ['message.queued', 'message.delivered'] as const) {
      const view = (reader: Reader, data: Record<string, unknown>) => new RunEventsView(reader, [GENERAL, FINANCE]).view(event(type, data)).data;
      for (const reader of [member, owner, OPENS_EVERY_FOLDER]) expect(view(reader, own)).toEqual(own);
      expect(view(member, { ...own, roots: [FINANCE] })).toEqual({ ...own, ...line });
      for (const reader of [owner, OPENS_EVERY_FOLDER]) expect(view(reader, { ...own, roots: [FINANCE] })).toEqual(own);
      expect(view(member, { ...own, roots: [GENERAL] })).toEqual(own);
    }
  });

  it('goes out as its type alone when nobody lists it: one stored by a version that had it', () => {
    for (const reader of [member, owner, OPENS_EVERY_FOLDER]) {
      const old = event('run.exported', { path: file, text: words });
      expect(new RunEventsView(reader, []).view(old)).toEqual({ ...old, data: { hidden: true } });
      // A name every object has is no type either.
      expect(new RunEventsView(reader, []).view(event('constructor', { text: words })).data).toEqual({ hidden: true });
    }
  });
});

describe('"Done · Undo" lines in a shared chat (contracts/chat-sharing.md, "Hidden parts")', () => {
  it("hide a change to a file the reader can't open, its name and undo too; the workspace's Guide shows", () => {
    const undo = { kind: 'restore', nodeId: '00000000-0000-4000-8000-0000000000b1', version: 3 };
    const finance = event('action.done', { tool: 'update_task', text: 'Moved FIN-4 to Done', path: '/Finance/tasks/FIN-4.md', undo });
    expect(new RunEventsView(member, []).view(finance).data).toEqual({ tool: 'update_task', hidden: true });
    expect(new RunEventsView(owner, []).view(finance).data).toEqual(finance.data);
    const general = event('action.done', { tool: 'restore_version', text: 'Restored plan.md to version 2', path: '/General/plan.md', undo });
    expect(new RunEventsView(member, []).view(general).data).toEqual(general.data);
    const guide = event('action.done', { tool: 'update_instructions', text: "Changed the workspace's Guide", path: null, undo: null });
    expect(new RunEventsView(member, []).view(guide).data).toEqual(guide.data);
  });

  it('names a routine a line is about for whoever may open it, and hides the line from everyone else', () => {
    const item = { kind: 'routine', id: '5f0c2a7e-1b3d-4c5e-8f9a-0b1c2d3e4f5a', change: 'changed' };
    const changed = event('action.done', { tool: 'update_routine', text: 'Changed a routine', path: null, undo: null, item });
    expect(new RunEventsView(member, []).view(changed, 'Weekly bug digest').data).toEqual({ ...changed.data, item: { ...item, name: 'Weekly bug digest' } });
    // No name: they can't open it, it is gone, or nobody could tell. The three read the same, an owner's too.
    for (const reader of [member, owner]) {
      expect(new RunEventsView(reader, []).view(changed).data).toEqual({ tool: 'update_routine', hidden: true });
      expect(new RunEventsView(reader, []).view(changed, '').data).toEqual({ tool: 'update_routine', hidden: true });
    }
    // Stored by a version that knows more kinds: hidden, never sent as it is.
    const later = event('action.done', { tool: 'update_agent', text: 'Changed an agent', path: null, undo: null, item: { kind: 'agent', id: 'a-1', change: 'changed' } });
    expect(new RunEventsView(owner, []).view(later).data).toEqual({ tool: 'update_agent', hidden: true });
  });
});
