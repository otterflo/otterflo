import { describe, expect, it } from 'vitest';
import type { StoredRunEvent } from '../../../runs/lib/run-events.js';
import type { SourceCatalog, SourceRules } from '../../../sources/lib/source-types.js';
import { readerFor, RunEventsView, type SourceContext, type TeamRoot } from '../hidden-parts.js';
import {
  GONE_SOURCE,
  type LevelSet,
  levelsFor,
  levelsIdOf,
  parseUseKey,
  personUses,
  recordedUses,
  seesAtLeast,
  type SourceFacts,
  type SourceUse,
  sourceReaderFor,
  stepUses,
  useKey,
  useWith,
  visibleKeys,
} from '../source-uses.js';

const GENERAL = '00000000-0000-4000-8000-0000000000a1';
const DATA = '00000000-0000-4000-8000-0000000000a2';
const teams: TeamRoot[] = [
  { id: 'general', name: 'General', key: 'GEN', rootId: GENERAL },
  { id: 'data', name: 'Customer data', key: 'DAT', rootId: DATA },
];
/** Opens both folders, so only data sources can hide anything here. */
const folders = readerFor(teams, { all: false, roots: new Set([GENERAL, DATA]) });

const SOURCE = '11111111-0000-4000-8000-000000000001';
const SUPPORT = '22222222-0000-4000-8000-000000000001';
const FINANCE = '22222222-0000-4000-8000-000000000002';

/** Support sees emails, Finance sees them masked, the default audience doesn't see them. Everyone sees ids. */
const rules = (): SourceRules => ({
  public: {
    contacts: {
      id: { default: 'visible', audiences: { [SUPPORT]: 'visible', [FINANCE]: 'visible' } },
      email: { default: 'hidden', audiences: { [SUPPORT]: 'visible', [FINANCE]: 'masked' }, mask: 'email' },
      phone: { default: 'hidden', audiences: { [SUPPORT]: 'masked', [FINANCE]: 'hidden' }, mask: 'phone' },
    },
  },
});
const catalog: SourceCatalog = {
  truncated: false,
  tables: [
    {
      schema: 'public',
      name: 'contacts',
      kind: 'table',
      rows: 120,
      columns: ['id', 'email', 'phone'].map((name) => ({ name, type: 'text', nullable: false, primaryKey: name === 'id' })),
    },
  ],
};

/** A look as an audience under these rules (the levels it saw travel with it). */
const look = (audienceId: string | null, r: SourceRules = rules()): SourceUse => useWith(SOURCE, audienceId, levelsFor({ catalog, rules: r }, audienceId));
const support = look(SUPPORT);
const finance = look(FINANCE);
const byDefault = look(null);
/** The same look as read back from the database: only its id, its levels in the source's level sets. */
const stored = (use: SourceUse): SourceUse => ({ sourceId: use.sourceId, audienceId: use.audienceId, levelsId: use.levelsId });
const setsOf = (...uses: SourceUse[]) => new Map<string, LevelSet>(uses.map((use) => [use.levelsId, { audienceKey: use.audienceId ?? 'default', levels: use.levels! }]));

const larkspur = (over: Partial<SourceFacts> = {}): SourceFacts => ({
  id: SOURCE,
  name: 'Larkspur',
  teamId: 'data',
  audiences: [
    { id: SUPPORT, name: 'Support', teamIds: ['success'], dbRole: null },
    { id: FINANCE, name: 'Finance', teamIds: ['finance'], dbRole: null },
  ],
  rules: rules(),
  catalog,
  levelSets: setsOf(support, finance, byDefault),
  ...over,
});
/** Readers by their teams (General and Customer data always). */
const readerIn = (team: string | null, sources: SourceFacts[] = [larkspur()]) =>
  sourceReaderFor(sources, new Set(['general', 'data', ...(team ? [team] : [])]));

describe('which reader may see what an agent looked at', () => {
  it('lets the same audience see, and an audience at least as open on every column it saw', () => {
    expect(readerIn('success').canSee(support)).toBe(true);
    expect(readerIn('finance').canSee(finance)).toBe(true);
    expect(readerIn(null).canSee(byDefault)).toBe(true);
    expect(readerIn('success').canSee(finance)).toBe(true);
    expect(readerIn('success').canSee(byDefault)).toBe(true);
    expect(readerIn('finance').canSee(byDefault)).toBe(true);
  });

  it('hides it from a stricter audience: masked where it was visible, hidden where it was masked', () => {
    expect(readerIn('finance').canSee(support)).toBe(false);
    expect(readerIn(null).canSee(finance)).toBe(false);
    expect(readerIn(null).canSee(support)).toBe(false);
  });

  it('compares the levels column by column, masks included', () => {
    const seen = { public: { contacts: { id: 'visible', email: 'masked:email' } } };
    expect(seesAtLeast({ public: { contacts: { id: 'visible', email: 'visible' } } }, seen)).toBe(true);
    expect(seesAtLeast({ public: { contacts: { id: 'visible', email: 'masked:email' } } }, seen)).toBe(true);
    // Another mask shows other parts of the value; the full mask less: neither is as open.
    expect(seesAtLeast({ public: { contacts: { id: 'visible', email: 'masked:full' } } }, seen)).toBe(false);
    expect(seesAtLeast({ public: { contacts: { id: 'visible', email: 'masked:name' } } }, seen)).toBe(false);
    expect(seesAtLeast({ public: { contacts: { id: 'visible', email: 'masked:email' } } }, { public: { contacts: { email: 'masked:full' } } })).toBe(true);
    expect(seesAtLeast({ public: { contacts: { id: 'visible' } } }, seen)).toBe(false);
    // A look that saw nothing hides nothing.
    expect(seesAtLeast({}, {})).toBe(true);
  });

  it('compares with what the look saw, so tightening the audience later hides it from that audience', () => {
    const tightened = rules();
    tightened.public!.contacts!.email!.audiences![SUPPORT] = 'masked';
    const after = larkspur({ rules: tightened });
    // Support's readers now see emails masked: what Support saw before is too much for them.
    expect(readerIn('success', [after]).canSee(support)).toBe(false);
    expect(readerIn('success', [after]).canSee(stored(support))).toBe(false);
    // A look made after the change is fine for them.
    expect(readerIn('success', [after]).canSee(look(SUPPORT, tightened))).toBe(true);
  });

  it('lets a loosened audience see what it couldn’t before', () => {
    const loosened = rules();
    loosened.public!.contacts!.email!.audiences![FINANCE] = 'visible';
    loosened.public!.contacts!.phone!.audiences![FINANCE] = 'masked';
    expect(readerIn('finance').canSee(support)).toBe(false);
    expect(readerIn('finance', [larkspur({ rules: loosened })]).canSee(stored(support))).toBe(true);
  });

  it('follows the reader’s teams now, first audience first', () => {
    expect(sourceReaderFor([larkspur()], new Set(['general', 'data', 'finance', 'success'])).canSee(support)).toBe(true);
  });

  it('hides a look whose levels aren’t on record, a deleted source, and everything from someone who left', () => {
    expect(readerIn('success', [larkspur({ levelSets: new Map() })]).canSee(stored(byDefault))).toBe(false);
    expect(readerIn('success').canSee({ ...stored(byDefault), levelsId: '' })).toBe(false);
    const gone = readerIn('success', []);
    expect(gone.canSee(support)).toBe(false);
    expect(gone.nameOf(SOURCE)).toBe(GONE_SOURCE);
    expect(readerIn('success').nameOf(SOURCE)).toBe('Larkspur');
    expect(sourceReaderFor([larkspur()], null).canSee(byDefault)).toBe(false);
  });

  it('lists the recorded keys a reader may be shown, for search', () => {
    expect(visibleKeys([larkspur()], readerIn('finance')).sort()).toEqual([useKey(finance), useKey(byDefault)].sort());
    expect(visibleKeys([larkspur()], readerIn('success')).sort()).toEqual([useKey(support), useKey(finance), useKey(byDefault)].sort());
  });

  it('keys uses as text and back, and fails closed on a key or a record without its levels', () => {
    expect(useKey(support)).toBe(`${SOURCE}:${SUPPORT}:${support.levelsId}`);
    expect(useKey(byDefault)).toBe(`${SOURCE}:default:${byDefault.levelsId}`);
    expect(parseUseKey(useKey(byDefault))).toEqual(stored(byDefault));
    expect(parseUseKey(`${SOURCE}:default`)).toEqual({ sourceId: SOURCE, audienceId: null, levelsId: '' });
    expect(parseUseKey('nonsense')).toBeNull();
    expect(recordedUses([{ sourceId: SOURCE, audienceId: SUPPORT }])).toEqual([{ sourceId: SOURCE, audienceId: SUPPORT, levelsId: '' }]);
    // Equal levels give one id; other levels another.
    expect(levelsIdOf(SOURCE, SUPPORT, support.levels!)).toBe(support.levelsId);
    expect(finance.levelsId).not.toBe(support.levelsId);
  });

  it('gives a person the sources they can query, as their audience, with their levels', () => {
    const elsewhere = larkspur({ id: 'other', name: 'Ledger', teamId: 'finance-folder' });
    expect(personUses([larkspur(), elsewhere], { manager: false, teamIds: new Set(['general', 'data', 'finance']) })).toEqual([finance]);
    expect(personUses([larkspur(), elsewhere], { manager: true, teamIds: new Set(['general']) }).map(stored)).toEqual([
      stored(byDefault),
      stored(useWith('other', null, byDefault.levels!)),
    ]);
    expect(personUses([larkspur()], null)).toEqual([]);
  });

  it("adds what a run's calls ran with: on the same source, or every call when the step's source couldn't be told", () => {
    const query = { name: 'query_source', server: 'otterflo' };
    const other = stored(useWith('other', null, {}));
    expect(stepUses({ tool: query, recorded: [finance], all: false, calls: [support, other], personNow: [] })).toEqual([finance, support]);
    expect(stepUses({ tool: query, recorded: [finance], all: true, calls: [support, other], personNow: [] })).toEqual([finance, support, other]);
    expect(stepUses({ tool: query, recorded: null, all: false, calls: [other], personNow: [byDefault] })).toEqual([byDefault, other]);
    expect(stepUses({ tool: { name: 'read_file', server: 'otterflo' }, recorded: null, all: false, calls: [other], personNow: [byDefault] })).toEqual([]);
  });
});

let seq = 0;
const event = (type: string, data: Record<string, unknown>): StoredRunEvent => ({ runId: 'r1', seq: ++seq, type, data });
const query = (stepId: string, extra: Record<string, unknown> = {}) =>
  event('step.started', { stepId, tool: { name: 'query_source', server: 'otterflo' }, title: 'Query Larkspur', roots: [DATA], ...extra });
const context = (team: string | null, calls: SourceContext['calls'] = [], personNow: SourceContext['personUses'] = []): SourceContext => ({
  reader: readerIn(team),
  personUses: personNow,
  calls,
});

describe("a chat run's events with data sources", () => {
  it('hides a query as a stricter audience, and everything the agent said after it', () => {
    const view = new RunEventsView(folders, [GENERAL, DATA], context(null));
    const shown = (e: StoredRunEvent) => view.view(e).data;
    expect(shown(event('message.delta', { text: 'Looking. ' }))).toEqual({ text: 'Looking. ' });
    expect(shown(query('q1', { sourceUses: [stored(finance)] }))).toEqual({ stepId: 'q1', hidden: true, dataSource: 'Larkspur' });
    expect(shown(event('step.finished', { stepId: 'q1', status: 'ok', summary: '2 rows' }))).toEqual({ stepId: 'q1', status: 'ok', hidden: true, dataSource: 'Larkspur' });
    expect(shown(event('message.delta', { text: 'a•••@' }))).toEqual({ hidden: true, sources: [], dataSources: ['Larkspur'] });
    expect(shown(event('message.completed', { messageId: 'm1', text: 'a•••@' }))).toEqual({ messageId: 'm1', hidden: true, sources: [], dataSources: ['Larkspur'] });
    const card = shown(
      event('approval.requested', {
        approval: { id: 'a1', runId: 'r1', tool: 'query_source', title: 'Query Larkspur', input: { source: 'Larkspur', sql: 'SELECT 1' }, status: 'pending' },
        roots: [DATA],
        sourceUses: [stored(finance)],
      }),
    );
    expect(card).toEqual({ approval: { id: 'a1', runId: 'r1', status: 'pending', hidden: true, sources: [], dataSources: ['Larkspur'] } });
    expect(shown(event('run.finished', { status: 'finished', summary: 'Two contacts.', changedFiles: [] }))).toEqual({
      status: 'finished',
      summary: null,
      changedFiles: [],
      hidden: true,
      sources: [],
      dataSources: ['Larkspur'],
    });
    expect(view.sourcesHidden()).toBe(true);
    expect(JSON.stringify(view.view(query('q2', { sourceUses: [stored(finance)] })))).not.toContain('sourceUses');
  });

  it('shows it to the same audience and to one at least as open, without the API’s own fields', () => {
    for (const team of ['finance', 'success']) {
      const view = new RunEventsView(folders, [GENERAL, DATA], context(team));
      expect(view.view(query('q1', { sourceUses: [stored(finance)] })).data).toEqual({ stepId: 'q1', tool: { name: 'query_source', server: 'otterflo' }, title: 'Query Larkspur' });
      expect(view.view(event('message.completed', { messageId: 'm1', text: 'a•••@' })).data).toEqual({ messageId: 'm1', text: 'a•••@' });
      expect(view.sourcesHidden()).toBe(false);
    }
  });

  it('hides what follows a message about a table from a stricter audience, and never sends what it recorded', () => {
    // `recall.used` with looks (contracts/agent-runs.md, "What a message is about").
    const told = event('recall.used', { roots: [DATA], chats: [], sourceUses: [stored(finance)] });
    const after = event('message.completed', { messageId: 'm1', text: 'a•••@' });
    const strict = new RunEventsView(folders, [GENERAL, DATA], context(null));
    expect(strict.view(told).data).toEqual({});
    expect(strict.view(after).data).toEqual({ messageId: 'm1', hidden: true, sources: [], dataSources: ['Larkspur'] });
    const same = new RunEventsView(folders, [GENERAL, DATA], context('finance'));
    same.view(told);
    expect(same.view(after).data).toEqual(after.data);
  });

  it('names the folder first when a folder hides the step too', () => {
    const member = readerFor(teams, { all: false, roots: new Set([GENERAL]) });
    const view = new RunEventsView(member, [GENERAL], context(null));
    expect(view.view(query('q1', { sourceUses: [stored(finance)] })).data).toEqual({ stepId: 'q1', hidden: true, source: 'Customer data' });
    expect(view.view(event('message.delta', { text: 'x' })).data).toEqual({ hidden: true, sources: ['Customer data'], dataSources: ['Larkspur'] });
  });

  it("counts what the run's calls actually ran as, so an audience that changed before the call can't slip through", () => {
    // Recorded as Finance at the step, but the call ran as Support (the person joined Customer success meanwhile).
    const view = new RunEventsView(folders, [GENERAL, DATA], context('finance', [support]));
    expect(view.view(query('q1', { sourceUses: [stored(finance)] })).data).toEqual({ stepId: 'q1', hidden: true, dataSource: 'Larkspur' });
    // A call recorded while a reader follows the run applies from the next refresh.
    const live = new RunEventsView(folders, [GENERAL, DATA], context('finance'));
    expect(live.view(query('q1', { sourceUses: [stored(finance)] })).data).toMatchObject({ title: 'Query Larkspur' });
    live.setReader(folders, context('finance', [support]));
    expect(live.view(event('step.finished', { stepId: 'q1', status: 'ok', summary: '2 rows' })).data).toMatchObject({ hidden: true, dataSource: 'Larkspur' });
    expect(live.view(event('message.delta', { text: 'x' })).data).toMatchObject({ hidden: true, dataSources: ['Larkspur'] });
  });

  it("fails closed for a step whose source couldn't be told, and for one stored before uses were recorded", () => {
    const unresolved = new RunEventsView(folders, [GENERAL, DATA], context('finance', [support]));
    expect(unresolved.view(query('q1', { sourceUses: [stored(finance)], sourceUsesAll: true })).data).toMatchObject({ hidden: true, dataSource: 'Larkspur' });
    const legacy = new RunEventsView(folders, [GENERAL, DATA], context('finance', [], [support]));
    expect(legacy.view(query('q1')).data).toMatchObject({ hidden: true, dataSource: 'Larkspur' });
    // describe_source too, and a legacy approval card for a source tool.
    const describe = new RunEventsView(folders, [GENERAL, DATA], context(null, [], [support]));
    expect(
      describe.view(event('step.started', { stepId: 'd1', tool: { name: 'describe_source', server: 'otterflo' }, title: 'Describe', roots: [DATA] })).data,
    ).toMatchObject({ hidden: true, dataSource: 'Larkspur' });
    const card = new RunEventsView(folders, [GENERAL, DATA], context(null, [], [support]));
    expect(card.view(event('approval.requested', { approval: { id: 'a1', tool: 'query_source', title: 'Query' }, roots: [DATA] })).data).toEqual({
      approval: { id: 'a1', hidden: true, sources: [], dataSources: ['Larkspur'] },
    });
    // Without any data source context (a code path that gave none), a recorded use stays hidden.
    expect(new RunEventsView(folders, [GENERAL, DATA]).view(query('q1', { sourceUses: [stored(byDefault)] })).data).toMatchObject({ hidden: true });
    // list_sources reads no data: it follows the folder rule only.
    const list = new RunEventsView(folders, [GENERAL, DATA], context(null, [], [support]));
    expect(list.view(event('step.started', { stepId: 'l1', tool: { name: 'list_sources', server: 'otterflo' }, title: 'List', roots: [GENERAL, DATA] })).data).toMatchObject({
      title: 'List',
    });
  });
});

describe("a source tool step's answer (its rows or columns)", () => {
  const answer = { tool: 'query_source', source: { id: SOURCE, name: 'Larkspur' }, sql: 'SELECT id, email FROM contacts', rows: [['1', 'a•••@quillfeather.example']] };
  const finished = (extra: Record<string, unknown>) => event('step.finished', { stepId: 'q1', status: 'ok', summary: 'Done', ...extra });

  it('reaches a reader who may see the step, without the API’s own fields', () => {
    for (const team of ['finance', 'success']) {
      const view = new RunEventsView(folders, [GENERAL, DATA], context(team, [finance]));
      expect(view.view(query('q1', { sourceUses: [stored(finance)], answerKey: 'k' })).data).toEqual({
        stepId: 'q1',
        tool: { name: 'query_source', server: 'otterflo' },
        title: 'Query Larkspur',
      });
      expect(view.view(finished({ answer, answerUse: stored(finance) })).data).toEqual({ stepId: 'q1', status: 'ok', summary: 'Done', answer });
    }
  });

  it('never reaches a stricter reader: the hidden marker, without rows or column names', () => {
    const view = new RunEventsView(folders, [GENERAL, DATA], context(null, [finance]));
    view.view(query('q1', { sourceUses: [stored(finance)], answerKey: 'k' }));
    const shown = view.view(finished({ answer, answerUse: stored(finance) })).data;
    expect(shown).toEqual({ stepId: 'q1', status: 'ok', hidden: true, dataSource: 'Larkspur' });
    expect(JSON.stringify(shown)).not.toContain('email');
  });

  it('fails closed when the answer’s own call is one the reader may not see, or has none on record', () => {
    // The step was recorded as Finance and the reader is Finance, but the answer came from a call as Support.
    const view = new RunEventsView(folders, [GENERAL, DATA], context('finance'));
    expect(view.view(query('q1', { sourceUses: [stored(finance)] })).data).toMatchObject({ title: 'Query Larkspur' });
    expect(view.view(finished({ answer, answerUse: stored(support) })).data).toEqual({ stepId: 'q1', status: 'ok', hidden: true, dataSource: 'Larkspur' });
    expect(view.view(finished({ answer })).data).toMatchObject({ hidden: true });
    expect(view.view(finished({ answer, answerUse: { sourceId: SOURCE, audienceId: FINANCE } })).data).toMatchObject({ hidden: true });
  });

  it('stays hidden, as the agent’s own words do, once the run used a folder the reader can’t open', () => {
    // The agent read Finance's files, then queried: its SQL could select what it read there as a literal.
    const FIN = '00000000-0000-4000-8000-0000000000a3';
    const member = readerFor([...teams, { id: 'finance', name: 'Finance', key: 'FIN', rootId: FIN }], { all: false, roots: new Set([GENERAL, DATA]) });
    const view = new RunEventsView(member, [GENERAL, DATA, FIN], context('finance', [finance]));
    expect(view.view(event('step.started', { stepId: 'r1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: [FIN] })).data).toMatchObject({
      hidden: true,
      source: 'Finance',
    });
    expect(view.view(query('q1', { sourceUses: [stored(finance)] })).data).toMatchObject({ title: 'Query Larkspur' });
    expect(view.view(finished({ answer, answerUse: stored(finance) })).data).toEqual({ stepId: 'q1', status: 'ok', hidden: true, source: 'Finance' });
  });
});
