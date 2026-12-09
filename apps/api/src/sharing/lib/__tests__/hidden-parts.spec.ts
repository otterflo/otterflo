import { describe, expect, it } from 'vitest';
import type { RunDto } from '../../../runs/dto/runs.dto.js';
import type { StoredRunEvent } from '../../../runs/lib/run-events.js';
import {
  attachmentFor,
  canOpenPath,
  ANOTHER_CHAT,
  GONE_FOLDER,
  hiddenChats,
  hiddenRoots,
  messageRoots,
  readerFor,
  RunEventsView,
  runFor,
  type TeamRoot,
  withMyFiles,
  withoutRoots,
} from '../hidden-parts.js';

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
    // A person's answer is never hidden.
    const resolved = { approvalId: 'a1', status: 'denied', decision: 'deny', by: { userId: 'u1', name: 'Alex Morgan' }, message: 'Not that file.' };
    expect(shown(event('approval.resolved', resolved))).toEqual(resolved);
    expect(
      shown(event('run.finished', { status: 'finished', summary: 'Revenue was up 12%.', usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: ['/General/summary.md', '/Finance/q4.md'], conflicts: [] })),
    ).toEqual({ status: 'finished', summary: null, usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, changedFiles: ['/General/summary.md'], conflicts: [], hidden: true, sources: ['Finance'], dataSources: [] });
    expect(view.usedRoots()).toEqual([GENERAL, FINANCE, DESIGN]);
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
});
