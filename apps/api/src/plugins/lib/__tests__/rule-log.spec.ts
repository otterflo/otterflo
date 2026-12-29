import { describe, expect, it } from 'vitest';
import type { PolicyTools } from '../../../plugin-policy/lib/policy.js';
import type { AccountRules } from '../abilities.js';
import { accountRuleChanges, type LoggedTool, recordRuleChanges, type RuleChange, ruleChangesOf } from '../rule-log.js';

/** An app with a tool that reads, one that organizes, two that post, one that spends and one that drafts. */
const TOOLS: LoggedTool[] = [
  { api: 'sample.items', title: 'Items', ability: 'read' },
  { api: 'sample.archive', title: 'Archive an item', ability: 'organize' },
  { api: 'sample.post', title: 'Create a post', ability: 'post' },
  { api: 'sample.reply', title: 'Reply to a post', ability: 'post' },
  { api: 'sample.budget', title: 'Change a budget', ability: 'spend' },
  { api: 'sample.draft', title: 'Draft a post', ability: 'draft' },
];

const account = (rules: AccountRules['rules'] = {}, api_rules: AccountRules['api_rules'] = {}): AccountRules => ({ rules, api_rules });
const changes = (before: AccountRules, after: AccountRules, policy: { before?: PolicyTools; after?: PolicyTools } = {}, tools = TOOLS): RuleChange[] =>
  accountRuleChanges('sample', { ...before, policy: policy.before }, { ...after, policy: policy.after ?? policy.before }, tools);
/** "post: ask → allowed", or "sample.post: ask → allowed" for one tool. */
const said = (list: RuleChange[]) => list.map((one) => `${one.ability ?? one.api}: ${one.from} → ${one.to}`);

describe('what changed in an account’s rules', () => {
  it('says an ability’s rule in its words, with what it was before', () => {
    expect(changes(account(), account({ post: 'allowed' }))).toEqual([{ ability: 'post', api: null, label: 'Post and reply', from: 'ask', to: 'allowed' }]);
    // A mailbox has words of its own.
    expect(accountRuleChanges('imap', account(), account({ send: 'off' }), [])).toEqual([{ ability: 'send', api: null, label: 'Send email and replies', from: 'ask', to: 'off' }]);
    expect(said(changes(account({ post: 'off' }), account()))).toEqual(['post: off → ask']);
  });

  it('says nothing when agents get the same as before', () => {
    expect(changes(account(), account())).toEqual([]);
    expect(changes(account({ post: 'off' }), account({ post: 'off' }))).toEqual([]);
    // The rule it has with none set, set.
    expect(changes(account(), account({ post: 'ask', read: 'allowed' }))).toEqual([]);
    expect(changes(account(), account({}, { 'sample.post': 'ask' }))).toEqual([]);
    // Something stored that is no rule, or one its ability doesn't take, holds nothing.
    expect(changes(account({ spend: 'allowed' }), account())).toEqual([]);
    expect(changes(account({}, { 'sample.budget': 'allowed' }), account())).toEqual([]);
  });

  it('reads drafts and organizing with no rule set as Allow in Auto, which is what they do', () => {
    expect(said(changes(account(), account({ draft: 'allowed', organize: 'ask' })))).toEqual(['draft: needs_approval → allowed', 'organize: needs_approval → ask']);
    expect(changes(account(), account({ draft: 'needs_approval' }))).toEqual([]);
    expect(said(changes(account({ organize: 'off' }), account()))).toEqual(['organize: off → needs_approval']);
    expect(said(changes(account({}, { 'sample.draft': 'off' }), account()))).toEqual(['sample.draft: off → needs_approval']);
  });

  it('says one tool’s rule by its name, and what it follows again when that goes', () => {
    expect(changes(account(), account({}, { 'sample.post': 'off' }))).toEqual([{ ability: null, api: 'sample.post', label: 'Create a post', from: 'ask', to: 'off' }]);
    expect(said(changes(account({ post: 'allowed' }, { 'sample.post': 'off' }), account({ post: 'allowed' })))).toEqual(['sample.post: off → allowed']);
  });

  it('says an ability once: the tools that follow it are in it, one with a rule of its own is not', () => {
    expect(said(changes(account({}, { 'sample.reply': 'off' }), account({ post: 'allowed' }, { 'sample.reply': 'off' })))).toEqual(['post: ask → allowed']);
    // A tool that had its own rule changes with its ability: people saw it apart, so it is said apart.
    expect(said(changes(account({ post: 'ask' }, { 'sample.post': 'ask' }), account({ post: 'allowed' })))).toEqual(['post: ask → allowed', 'sample.post: ask → allowed']);
    expect(said(changes(account({}, { 'sample.post': 'off' }), account({ post: 'allowed' })))).toEqual(['post: ask → allowed', 'sample.post: off → allowed']);
  });

  it('keeps an order: abilities first, then tools as the app lists them', () => {
    const after = account({ change: 'off', post: 'off', read: 'ask' }, { 'sample.budget': 'off', 'sample.items': 'off' });
    expect(said(changes(account(), after))).toEqual(['read: allowed → ask', 'post: ask → off', 'change: ask → off', 'sample.items: allowed → off', 'sample.budget: ask → off']);
  });

  it('knows the abilities while the app’s tools can’t be read', () => {
    expect(said(changes(account(), account({ post: 'off' }, { 'sample.post': 'ask' }), {}, []))).toEqual(['post: ask → off']);
  });

  describe('with the workspace’s policy', () => {
    const floor = (...apis: string[]): PolicyTools => Object.fromEntries(apis.map((api) => [api, { kind: 'floor', rule: 'ask' }]));
    const lock = (...apis: string[]): PolicyTools => Object.fromEntries(apis.map((api) => [api, { kind: 'lock', rule: 'off' }]));

    it('says the tools whose rule it lowers, and gives back', () => {
      const open = account({ post: 'allowed' });
      expect(said(changes(open, open, { before: {}, after: floor('sample.post') }))).toEqual(['sample.post: allowed → ask']);
      expect(said(changes(open, open, { before: floor('sample.post'), after: {} }))).toEqual(['sample.post: ask → allowed']);
      expect(said(changes(open, open, { before: floor('sample.post'), after: lock('sample.post') }))).toEqual(['sample.post: ask → off']);
    });

    it('says nothing for an account that is as strict already', () => {
      expect(changes(account(), account(), { before: {}, after: floor('sample.post', 'sample.reply') })).toEqual([]);
      expect(changes(account({ post: 'off' }), account({ post: 'off' }), { before: {}, after: lock('sample.post') })).toEqual([]);
    });

    it('says the ability when it holds all of its tools the same', () => {
      const open = account({ post: 'allowed' });
      expect(said(changes(open, open, { before: {}, after: floor('sample.post', 'sample.reply') }))).toEqual(['post: allowed → ask']);
      // One of them had a rule of its own.
      const mixed = account({ post: 'allowed' }, { 'sample.reply': 'needs_approval' });
      expect(said(changes(mixed, mixed, { before: {}, after: floor('sample.post', 'sample.reply') }))).toEqual(['post: allowed → ask', 'sample.reply: needs_approval → ask']);
    });

    it('says that money asks, whatever a lock says', () => {
      const open: PolicyTools = { 'sample.budget': { kind: 'lock', rule: 'allowed' } };
      expect(changes(account(), account(), { before: {}, after: open })).toEqual([]);
      expect(said(changes(account({ spend: 'off' }), account({ spend: 'off' }), { before: {}, after: open }))).toEqual(['spend: off → ask']);
    });

    it('says what agents could do, for a rule changed under it', () => {
      const held = { before: floor('sample.post', 'sample.reply') };
      expect(said(changes(account({ post: 'allowed' }), account({ post: 'off' }), held))).toEqual(['post: ask → off']);
      // Held at Ask first either way: the account's own rule is what changed.
      expect(said(changes(account({ post: 'allowed' }), account({ post: 'ask' }), held))).toEqual(['post: allowed → ask']);
      // One tool is held and follows its ability: its ability says it.
      expect(said(changes(account({ post: 'allowed' }), account({ post: 'off' }), { before: floor('sample.post') }))).toEqual(['post: allowed → off']);
    });
  });
});

describe('the lines as they are kept', () => {
  const sent = async (lines: Parameters<typeof recordRuleChanges>[2], by: Parameters<typeof recordRuleChanges>[3]) => {
    const calls: unknown[][] = [];
    await recordRuleChanges({ query: async (_sql: string, params?: unknown[]) => void calls.push(params ?? []) as never }, 'ws', lines, by);
    return calls;
  };
  const line = { ability: 'post', api: null, label: 'Post and reply', from: 'ask', to: 'allowed' } as const;

  it('writes nothing when nothing changed', async () => {
    expect(await sent([], { userId: 'dana' })).toEqual([]);
  });

  it('writes them in one statement, each account’s in its own order', async () => {
    const calls = await sent(
      [
        { ...line, accountId: 'a1' },
        { ability: null, api: 'sample.post', label: 'Create a post', from: 'off', to: 'ask', accountId: 'a1' },
        { ...line, accountId: 'a2' },
        { ability: null, api: 'search', label: 'Search', from: 'off', to: 'ask', mcpServerId: 'm1' },
      ],
      { userId: 'dana', runId: 'run' },
    );
    expect(calls).toEqual([
      [
        'ws',
        'dana',
        'run',
        false,
        ['a1', 'a1', 'a2', null],
        [null, null, null, 'm1'],
        ['post', null, 'post', null],
        [null, 'sample.post', null, 'search'],
        ['Post and reply', 'Create a post', 'Post and reply', 'Search'],
        ['ask', 'off', 'ask', 'off'],
        ['allowed', 'ask', 'allowed', 'ask'],
        [0, 1, 0, 0],
      ],
    ]);
  });

  it('keeps a tool’s title to one line, cut, with nothing in it that hides or turns words round', async () => {
    const label = async (text: string) => ((await sent([{ ...line, label: text, mcpServerId: 'm1' }], { userId: null }))[0]![8] as string[])[0];
    expect(await label('  Search\r\n\tcontacts ')).toBe('Search contacts');
    expect(await label('Search\u202e\u2066 stcatnoc\u200b\u0000')).toBe('Search stcatnoc');
    expect(await label('Search 👩‍👩‍👧 contacts')).toBe('Search 👩‍👩‍👧 contacts');
    expect(await label('\u202e')).toBe('A tool');
    const long = await label(`${'Find a contact by name. '.repeat(30)}`);
    expect(long!.length).toBeLessThanOrEqual(120);
    expect(long!.endsWith('…')).toBe(true);
  });

  it('reads the newest, with who and when, and null when nothing is known', async () => {
    const at = new Date('2026-12-02T09:30:00.123Z');
    const row = { ability: 'post', api: null, label: 'Post and reply', from_rule: 'ask', to_rule: 'allowed', user_id: 'dana', user_name: 'Dana Brooks', agent: false, by_policy: false, created_at: at };
    const read = (rows: unknown[]) => ruleChangesOf({ query: async () => rows as never }, { accountId: 'a1' });
    expect(await read([])).toEqual({ ruleChanges: [], changedAt: null });
    expect(await read([row, { ...row, user_id: null, user_name: null, agent: true, by_policy: true, created_at: new Date('2026-12-01T09:30:00.000Z') }])).toEqual({
      ruleChanges: [
        { ability: 'post', api: null, label: 'Post and reply', from: 'ask', to: 'allowed', by: { userId: 'dana', name: 'Dana Brooks' }, agent: false, policy: false, at: '2026-12-02T09:30:00.123Z' },
        { ability: 'post', api: null, label: 'Post and reply', from: 'ask', to: 'allowed', by: null, agent: true, policy: true, at: '2026-12-01T09:30:00.000Z' },
      ],
      changedAt: '2026-12-02T09:30:00.123Z',
    });
  });
});
