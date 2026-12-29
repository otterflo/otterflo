import { describe, expect, it } from 'vitest';
import type { StoredRunEvent } from '../../../runs/lib/run-events.js';
import { OPENS_EVERY_FOLDER, readerFor, RunEventsView, SEES_EVERY_SOURCE, type TeamRoot } from '../hidden-parts.js';
import {
  type AccountFacts,
  accountsNamed,
  GONE_ACCOUNT,
  isPluginCallTool,
  ownAccountsAmong,
  pluginReaderFor,
  pluginStepTarget,
  type RunQuery,
  type TaskAccountFacts,
  taskRunAccounts,
  taskRunPluginReader,
  taskRunsHiddenFrom,
  taskStepAccounts,
  usableAccounts,
} from '../plugin-uses.js';
import { NOWHERE, stepPlaces } from '../step-places.js';

const GENERAL_TEAM = 'tg';
const SALES_TEAM = 'ts';
const MARKETING_TEAM = 'tm';
const ALEX = '00000000-0000-4000-8000-00000000a1e7';
const SAM = '00000000-0000-4000-8000-0000000005a3';

const MAILBOX = '00000000-0000-4000-8000-0000000000b1';
const SALES_INBOX = '00000000-0000-4000-8000-0000000000b2';
const NOTION = '00000000-0000-4000-8000-0000000000b3';
const LEADS_ONLY = '00000000-0000-4000-8000-0000000000b4';

const accounts: AccountFacts[] = [
  // Alex's own mailbox.
  { id: MAILBOX, name: "Alex's Email", handle: 'alex@acme.example', ownerKind: 'person', ownerUserId: ALEX, teamIds: [], general: false },
  // The workspace's, for Sales.
  { id: SALES_INBOX, name: 'Acme sales inbox', handle: 'sales@acme.example', ownerKind: 'workspace', ownerUserId: null, teamIds: [SALES_TEAM], general: false },
  // The workspace's, for everyone.
  { id: NOTION, name: 'Acme Notion', handle: 'Acme', ownerKind: 'workspace', ownerUserId: null, teamIds: [GENERAL_TEAM], general: true },
  // The workspace's, for one folder only: no chat run reaches it.
  { id: LEADS_ONLY, name: 'Acme LinkedIn', handle: '@acme', ownerKind: 'workspace', ownerUserId: null, teamIds: [], general: false },
];

const alex = { userId: ALEX, manager: false, teamIds: new Set([GENERAL_TEAM, SALES_TEAM]) };
const sam = { userId: SAM, manager: false, teamIds: new Set([GENERAL_TEAM, MARKETING_TEAM]) };
const owner = { userId: '00000000-0000-4000-8000-0000000000ad', manager: true, teamIds: new Set([GENERAL_TEAM]) };

describe('who could use an app account in a chat run of their own', () => {
  it("someone's own account: only its person, owners included out", () => {
    expect(pluginReaderFor(accounts, alex).canUse(MAILBOX)).toBe(true);
    expect(pluginReaderFor(accounts, sam).canUse(MAILBOX)).toBe(false);
    expect(pluginReaderFor(accounts, owner).canUse(MAILBOX)).toBe(false);
  });

  it("a workspace account: the teams its whole-team entries name, General everyone, owners and admins every team", () => {
    expect(pluginReaderFor(accounts, alex).canUse(SALES_INBOX)).toBe(true);
    expect(pluginReaderFor(accounts, sam).canUse(SALES_INBOX)).toBe(false);
    expect(pluginReaderFor(accounts, owner).canUse(SALES_INBOX)).toBe(true);
    expect(pluginReaderFor(accounts, sam).canUse(NOTION)).toBe(true);
    // A folder entry reaches no chat run, not even an owner's.
    expect(pluginReaderFor(accounts, owner).canUse(LEADS_ONLY)).toBe(false);
  });

  it('someone who left uses none, and an account removed since is hidden from everyone', () => {
    expect(pluginReaderFor(accounts, null).canUse(NOTION)).toBe(false);
    const gone = '00000000-0000-4000-8000-0000000000ff';
    expect(pluginReaderFor(accounts, owner).canUse(gone)).toBe(false);
    expect(pluginReaderFor(accounts, owner).nameOf(gone)).toBe(GONE_ACCOUNT);
    expect(usableAccounts(accounts, alex).sort()).toEqual([NOTION, MAILBOX, SALES_INBOX].sort());
  });
});

describe("a plugin call's step names its account", () => {
  it('by plugin (a name, a handle in any case with @ optional, or an id), or by the request it reads', () => {
    expect(pluginStepTarget({ name: 'run_plugin_api' }, { api: 'imap.search', plugin: ' Alex@Acme.example ' })).toEqual({ kind: 'plugin', name: 'Alex@Acme.example' });
    expect(pluginStepTarget({ name: 'get_plugin_result' }, { requestId: 'req_1' })).toEqual({ kind: 'request', requestId: 'req_1' });
    expect(pluginStepTarget({ name: 'change_plugin_rules' }, { plugin: "Alex's Email", changes: [{ ability: 'send', rule: 'allowed' }] })).toEqual({ kind: 'plugin', name: "Alex's Email" });
    expect(accountsNamed(accounts, 'ALEX@acme.example')).toEqual([MAILBOX]);
    expect(accountsNamed(accounts, 'acme')).toEqual([NOTION, LEADS_ONLY]);
    expect(accountsNamed(accounts, SALES_INBOX)).toEqual([SALES_INBOX]);
    // A name first, in any case, as run_plugin_api picks it.
    expect(accountsNamed(accounts, 'acme LINKEDIN')).toEqual([LEADS_ONLY]);
    expect(accountsNamed(accounts, "Alex's Email")).toEqual([MAILBOX]);
  });

  it("can't be told without plugin, without input, or from input cut short", () => {
    expect(pluginStepTarget({ name: 'run_plugin_api' }, { api: 'imap.search', input: { query: 'invoice' } })).toEqual({ kind: 'unknown' });
    expect(pluginStepTarget({ name: 'run_plugin_api' }, undefined)).toEqual({ kind: 'unknown' });
    expect(pluginStepTarget({ name: 'run_plugin_api' }, { plugin: 'alex@acme.example', inputTruncated: true })).toEqual({ kind: 'unknown' });
    expect(pluginStepTarget({ name: 'get_plugin_result' }, { requestId: '  ' })).toEqual({ kind: 'unknown' });
  });

  it('is one of the tools that reach an account: a change of its rules is hidden as a call of it is', () => {
    for (const name of ['run_plugin_api', 'get_plugin_result', 'change_plugin_rules']) expect(isPluginCallTool({ name, server: 'otterflo' }), name).toBe(true);
    for (const name of ['list_plugins', 'find_plugin_apis', 'describe_plugin_api']) expect(isPluginCallTool({ name, server: 'otterflo' }), name).toBe(false);
  });

  it('works in no folder, whatever it names', () => {
    for (const name of ['list_plugins', 'find_plugin_apis', 'describe_plugin_api', 'run_plugin_api', 'get_plugin_result', 'change_plugin_rules']) {
      expect(stepPlaces({ name, server: 'otterflo' }, { plugin: '/Finance/q4.md' }), name).toEqual(NOWHERE);
      expect(stepPlaces({ name, server: 'otterflo' }, undefined), name).toEqual(NOWHERE);
    }
  });
});

describe('a chat run that used an app account, as each reader sees it', () => {
  const ROOT = '00000000-0000-4000-8000-0000000000c1';
  const teams: TeamRoot[] = [{ id: GENERAL_TEAM, name: 'General', key: 'GEN', rootId: ROOT }];
  const folders = readerFor(teams, { all: false, roots: new Set([ROOT]) });
  let seq = 0;
  const event = (type: string, data: Record<string, unknown>): StoredRunEvent => ({ runId: 'r1', seq: ++seq, type, data });
  const tool = { name: 'run_plugin_api', server: 'otterflo' };
  const events = () => [
    event('step.started', { stepId: 's1', title: 'Search email', tool, roots: [], pluginUses: [MAILBOX] }),
    event('plugin.used', { accounts: [MAILBOX] }),
    event('step.finished', { stepId: 's1', status: 'ok', summary: '3 invoices from Globex' }),
    event('message.completed', { messageId: 'm1', text: 'Globex sent 3 invoices this week.' }),
    event('approval.requested', {
      roots: [],
      pluginUses: [MAILBOX],
      approval: { id: 'a1', tool: 'run_plugin_api', title: 'Send this email to riley@globex.example?', input: { api: 'imap.send' }, plugin: { preview: { kind: 'email', body: 'Paid.' } }, status: 'pending' },
    }),
    event('run.finished', { status: 'finished', summary: 'Answered from 3 invoices.', changedFiles: [], conflicts: [] }),
  ];

  it("hides the call, and what follows it, from readers who couldn't use the account, naming it", () => {
    const view = new RunEventsView(folders, [ROOT], undefined, pluginReaderFor(accounts, sam));
    const [started, used, finished, message, card, end] = events().map((item) => view.view(item));
    expect(started!.data).toEqual({ stepId: 's1', hidden: true, plugin: "Alex's Email" });
    expect(used!.data).toEqual({});
    expect(finished!.data).toEqual({ stepId: 's1', status: 'ok', hidden: true, plugin: "Alex's Email" });
    expect(message!.data).toEqual({ messageId: 'm1', hidden: true, sources: [], dataSources: [], plugins: ["Alex's Email"] });
    // A write card's preview goes with its title and input.
    expect(card!.data).toEqual({ approval: { id: 'a1', status: 'pending', hidden: true, sources: [], dataSources: [], plugins: ["Alex's Email"] } });
    expect(end!.data).toMatchObject({ summary: null, hidden: true, plugins: ["Alex's Email"] });
    expect(view.contentHidden()).toBe(true);
  });

  it('shows it all to the person whose account it is, without what the API recorded', () => {
    const view = new RunEventsView(folders, [ROOT], undefined, pluginReaderFor(accounts, alex));
    const [started, used, finished, message, card, end] = events().map((item) => view.view(item));
    expect(started!.data).toEqual({ stepId: 's1', title: 'Search email', tool });
    expect(used!.data).toEqual({});
    expect(finished!.data).toEqual({ stepId: 's1', status: 'ok', summary: '3 invoices from Globex' });
    expect(message!.data).toEqual({ messageId: 'm1', text: 'Globex sent 3 invoices this week.' });
    expect(card!.data).toMatchObject({ approval: { title: 'Send this email to riley@globex.example?', plugin: { preview: { kind: 'email' } } } });
    expect(end!.data).toMatchObject({ summary: 'Answered from 3 invoices.' });
    expect(view.contentHidden()).toBe(false);
  });

  it("marks a step whose account couldn't be told unplaced, and hides what follows by the call's own record", () => {
    const view = new RunEventsView(folders, [ROOT], undefined, pluginReaderFor(accounts, sam));
    // The step named no account: it counts every one Alex could use, his mailbox among them.
    const started = view.view(event('step.started', { stepId: 's2', title: 'Run a plugin API', tool, roots: [], pluginUses: [MAILBOX, NOTION], unplaced: true }));
    expect(started.data).toEqual({ stepId: 's2', hidden: true, unplaced: true });
    // The call picked the Notion workspace, which Sam can use too: what follows shows.
    view.view(event('plugin.used', { accounts: [NOTION] }));
    expect(view.view(event('message.completed', { messageId: 'm2', text: 'Posted.' })).data).toEqual({ messageId: 'm2', text: 'Posted.' });
  });

  it('fails closed when it is given no accounts to check', () => {
    const view = new RunEventsView(folders, [ROOT]);
    view.view(event('plugin.used', { accounts: [NOTION] }));
    expect(view.view(event('message.delta', { text: 'Hi' })).data).toEqual({ hidden: true, sources: [], dataSources: [], plugins: [GONE_ACCOUNT] });
  });
});

describe('the accounts a task run may use (contracts/plugins.md, "Task runs")', () => {
  const SALES_ROOT = '00000000-0000-4000-8000-0000000000e1';
  const GENERAL_ROOT = '00000000-0000-4000-8000-0000000000e2';
  const sales = { rootId: SALES_ROOT, path: '/Sales' };
  const leads = { rootId: SALES_ROOT, path: '/Sales/Leads' };
  const general = { rootId: GENERAL_ROOT, path: '/General' };
  const taskAccounts: TaskAccountFacts[] = [
    { id: MAILBOX, ownerKind: 'person', ownerUserId: ALEX, entries: [] },
    { id: SALES_INBOX, ownerKind: 'workspace', ownerUserId: null, entries: [{ rootId: SALES_ROOT, folder: null }] },
    { id: NOTION, ownerKind: 'workspace', ownerUserId: null, entries: [{ rootId: GENERAL_ROOT, folder: null }] },
    { id: LEADS_ONLY, ownerKind: 'workspace', ownerUserId: null, entries: [{ rootId: SALES_ROOT, folder: '/Sales/Leads' }] },
  ];

  it("keeps someone's own account to a one-person team: a team of two can't use one member's own", () => {
    expect(taskRunAccounts(taskAccounts, sales, [ALEX])).toEqual([MAILBOX, SALES_INBOX]);
    // The run's person counts once, whether or not they are in the team too.
    expect(taskRunAccounts(taskAccounts, sales, [ALEX, ALEX])).toContain(MAILBOX);
    expect(taskRunAccounts(taskAccounts, sales, [ALEX, SAM])).toEqual([SALES_INBOX]);
    // A run for Sam never uses Alex's, alone or not.
    expect(taskRunAccounts(taskAccounts, sales, [SAM])).not.toContain(MAILBOX);
  });

  it("offers a workspace account its entries reach the task's folder by, the same for every member", () => {
    expect(taskRunAccounts(taskAccounts, leads, [ALEX, SAM])).toEqual([SALES_INBOX, LEADS_ONLY]);
    expect(taskRunAccounts(taskAccounts, { rootId: SALES_ROOT, path: '/sales/leads/2027' }, [ALEX, SAM])).toEqual([SALES_INBOX, LEADS_ONLY]);
    // General's entry reaches tasks in General's folder only, as a task run keeps to its team.
    expect(taskRunAccounts(taskAccounts, general, [ALEX, SAM])).toEqual([NOTION]);
    expect(taskRunAccounts(taskAccounts, { rootId: SALES_ROOT, path: '/Sales/Leadership' }, [SAM])).toEqual([SALES_INBOX]);
  });

  it('uses nothing without members to check (a task with no team)', () => {
    expect(taskRunAccounts(taskAccounts, sales, [])).toEqual([]);
  });

  it("uses the run's person's own account in a team of several when the team uses its provider each person's way", () => {
    const SAM_MAIL = '00000000-0000-4000-8000-0000000000f1';
    const ALEX_NOTION = '00000000-0000-4000-8000-0000000000f2';
    const withProviders: TaskAccountFacts[] = [
      { ...taskAccounts[0]!, provider: 'gmail' },
      { id: SAM_MAIL, ownerKind: 'person', ownerUserId: SAM, provider: 'gmail', entries: [] },
      { id: ALEX_NOTION, ownerKind: 'person', ownerUserId: ALEX, provider: 'notion', entries: [] },
      ...taskAccounts.slice(1).map((account) => ({ ...account, provider: 'notion' })),
    ];
    const gmailEach = { personId: ALEX, providers: new Set(['gmail']) };
    // Alex's run in a team of two: his own Gmail, never Sam's, and not his own Notion (shared there).
    expect(taskRunAccounts(withProviders, sales, [ALEX, SAM], gmailEach)).toEqual([MAILBOX, SALES_INBOX]);
    // Sam's run: Sam's own Gmail only.
    expect(taskRunAccounts(withProviders, sales, [SAM, ALEX], { personId: SAM, providers: new Set(['gmail']) })).toEqual([SAM_MAIL, SALES_INBOX]);
    // Without the setting, a team of two uses no one's own.
    expect(taskRunAccounts(withProviders, sales, [ALEX, SAM])).toEqual([SALES_INBOX]);
    expect(taskRunAccounts(withProviders, sales, [ALEX, SAM], { personId: ALEX, providers: new Set() })).toEqual([SALES_INBOX]);
  });
});

describe("a task run's parts drawn from someone's own account (contracts/plugins.md, \"Task runs\")", () => {
  const OWNER = owner.userId;
  const GONE = '00000000-0000-4000-8000-0000000000ff';
  let seq = 0;
  const event = (type: string, data: Record<string, unknown>): StoredRunEvent => ({ runId: 'r2', seq: ++seq, type, data });
  const tool = { name: 'run_plugin_api', server: 'otterflo' };
  // Alex's one-person team: the run reads his own mailbox, then posts as the workspace's page.
  const events = () => [
    event('step.started', { stepId: 's1', title: 'Search email', tool, roots: [], pluginUses: [MAILBOX] }),
    event('plugin.used', { accounts: [MAILBOX] }),
    event('step.finished', { stepId: 's1', status: 'ok', summary: '3 invoices from Globex' }),
    event('step.started', { stepId: 's2', title: 'Read /Sales/plan.md', tool: { name: 'read_file', server: 'otterflo' } }),
    event('message.completed', { messageId: null, text: 'Globex sent 3 invoices this week.' }),
    event('run.finished', { status: 'finished', summary: 'Answered from 3 invoices.', changedFiles: ['/Sales/notes.md', '/Elsewhere/x.md'], conflicts: [] }),
  ];

  it("shows only to that person: an owner outside the team sees the step and what followed hidden, naming the account", () => {
    const view = new RunEventsView(OPENS_EVERY_FOLDER, [], SEES_EVERY_SOURCE, taskRunPluginReader(accounts, OWNER, ALEX));
    const [started, used, finished, other, message, end] = events().map((item) => view.view(item));
    expect(started!.data).toEqual({ stepId: 's1', hidden: true, plugin: "Alex's Email" });
    expect(used!.data).toEqual({});
    expect(finished!.data).toEqual({ stepId: 's1', status: 'ok', hidden: true, plugin: "Alex's Email" });
    // Folders hide nothing in a task run: a step that used none of the account stays.
    expect(other!.data).toEqual({ stepId: 's2', title: 'Read /Sales/plan.md', tool: { name: 'read_file', server: 'otterflo' } });
    expect(message!.data).toEqual({ messageId: null, hidden: true, sources: [], dataSources: [], plugins: ["Alex's Email"] });
    // Changed files stay listed, wherever they are; the summary goes.
    expect(end!.data).toMatchObject({ summary: null, hidden: true, plugins: ["Alex's Email"], changedFiles: ['/Sales/notes.md', '/Elsewhere/x.md'] });
  });

  it('shows it all to the person, and workspace accounts to everyone', () => {
    const view = new RunEventsView(OPENS_EVERY_FOLDER, [], SEES_EVERY_SOURCE, taskRunPluginReader(accounts, ALEX, ALEX));
    const shown = events().map((item) => view.view(item).data);
    expect(shown[0]).toEqual({ stepId: 's1', title: 'Search email', tool });
    expect(shown[5]).toMatchObject({ summary: 'Answered from 3 invoices.' });
    expect(JSON.stringify(shown)).not.toContain('pluginUses');
    const reader = taskRunPluginReader(accounts, SAM, ALEX);
    expect([SALES_INBOX, NOTION, LEADS_ONLY].map((id) => reader.canUse(id))).toEqual([true, true, true]);
    expect(reader.canUse(MAILBOX)).toBe(false);
  });

  it('keeps showing an account removed since to the run’s person only', () => {
    expect(taskRunPluginReader(accounts, ALEX, ALEX).canUse(GONE)).toBe(true);
    expect(taskRunPluginReader(accounts, OWNER, ALEX).canUse(GONE)).toBe(false);
    expect(taskRunPluginReader(accounts, OWNER, ALEX).nameOf(GONE)).toBe(GONE_ACCOUNT);
  });

  it("records a step only for someone's own account in the run's set, unplaced when the step doesn't say which", () => {
    expect(ownAccountsAmong(accounts, [SALES_INBOX, MAILBOX, MAILBOX])).toEqual([MAILBOX]);
    const set = [MAILBOX, NOTION];
    expect(taskStepAccounts(accounts, set, { kind: 'plugin', name: 'alex@acme.example' }, null)).toEqual({ accounts: [MAILBOX], unplaced: false });
    // A workspace account hides nothing.
    expect(taskStepAccounts(accounts, set, { kind: 'plugin', name: 'Acme' }, null)).toBeNull();
    expect(taskStepAccounts(accounts, set, { kind: 'request', requestId: 'req_1' }, NOTION)).toBeNull();
    expect(taskStepAccounts(accounts, set, { kind: 'request', requestId: 'req_1' }, MAILBOX)).toEqual({ accounts: [MAILBOX], unplaced: false });
    // Can't tell, or names nothing in the set: every own account of the set, unplaced.
    expect(taskStepAccounts(accounts, set, { kind: 'unknown' }, null)).toEqual({ accounts: [MAILBOX], unplaced: true });
    expect(taskStepAccounts(accounts, set, { kind: 'plugin', name: 'sales@acme.example' }, null)).toEqual({ accounts: [MAILBOX], unplaced: true });
    // A set with no one's own account records nothing.
    expect(taskStepAccounts(accounts, [NOTION, SALES_INBOX], { kind: 'unknown' }, null)).toBeNull();
  });

  it("hides the summary of someone else's task run that used someone's own account, in one query for a list", async () => {
    const rows = [
      { run_id: 'r-mail', account: MAILBOX, owner_kind: 'person', owner_user_id: ALEX },
      { run_id: 'r-page', account: NOTION, owner_kind: 'workspace', owner_user_id: null },
      { run_id: 'r-gone', account: GONE, owner_kind: null, owner_user_id: null },
    ];
    const asked: unknown[][] = [];
    const query: RunQuery = async (_sql, params) => {
      asked.push(params);
      return rows.filter((row) => (params[0] as string[]).includes(row.run_id));
    };
    const runs = [
      { id: 'r-mail', kind: 'task', startedBy: ALEX },
      { id: 'r-page', kind: 'task', startedBy: ALEX },
      { id: 'r-gone', kind: 'task', startedBy: ALEX },
      { id: 'r-chat', kind: 'chat', startedBy: ALEX },
    ];
    expect([...(await taskRunsHiddenFrom(query, OWNER, runs))].sort()).toEqual(['r-gone', 'r-mail']);
    expect(asked).toEqual([[['r-mail', 'r-page', 'r-gone']]]);
    // The run's own person: no query, nothing hidden.
    expect((await taskRunsHiddenFrom(query, ALEX, runs)).size).toBe(0);
    expect(asked).toHaveLength(1);
  });
});
