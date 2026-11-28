import { describe, expect, it } from 'vitest';
import type { StoredRunEvent } from '../../../runs/lib/run-events.js';
import { readerFor, RunEventsView, type TeamRoot } from '../hidden-parts.js';
import {
  type AccountFacts,
  accountsNamed,
  GONE_ACCOUNT,
  pluginReaderFor,
  pluginStepTarget,
  type TaskAccountFacts,
  taskRunAccounts,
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
const LINKEDIN = '00000000-0000-4000-8000-0000000000b3';
const LEADS_ONLY = '00000000-0000-4000-8000-0000000000b4';

const accounts: AccountFacts[] = [
  // Alex's own mailbox.
  { id: MAILBOX, handle: 'alex@acme.example', ownerKind: 'person', ownerUserId: ALEX, teamIds: [], general: false },
  // The workspace's, for Sales.
  { id: SALES_INBOX, handle: 'sales@acme.example', ownerKind: 'workspace', ownerUserId: null, teamIds: [SALES_TEAM], general: false },
  // The workspace's, for everyone.
  { id: LINKEDIN, handle: 'Acme', ownerKind: 'workspace', ownerUserId: null, teamIds: [GENERAL_TEAM], general: true },
  // The workspace's, for one folder only: no chat run reaches it.
  { id: LEADS_ONLY, handle: '@acme', ownerKind: 'workspace', ownerUserId: null, teamIds: [], general: false },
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
    expect(pluginReaderFor(accounts, sam).canUse(LINKEDIN)).toBe(true);
    // A folder entry reaches no chat run, not even an owner's.
    expect(pluginReaderFor(accounts, owner).canUse(LEADS_ONLY)).toBe(false);
  });

  it('someone who left uses none, and an account removed since is hidden from everyone', () => {
    expect(pluginReaderFor(accounts, null).canUse(LINKEDIN)).toBe(false);
    const gone = '00000000-0000-4000-8000-0000000000ff';
    expect(pluginReaderFor(accounts, owner).canUse(gone)).toBe(false);
    expect(pluginReaderFor(accounts, owner).nameOf(gone)).toBe(GONE_ACCOUNT);
    expect(usableAccounts(accounts, alex).sort()).toEqual([LINKEDIN, MAILBOX, SALES_INBOX].sort());
  });
});

describe("a plugin call's step names its account", () => {
  it('by plugin (an id, or a handle in any case with @ optional), or by the request it reads', () => {
    expect(pluginStepTarget({ name: 'run_plugin_api' }, { api: 'gmail.search', plugin: ' Alex@Acme.example ' })).toEqual({ kind: 'plugin', name: 'Alex@Acme.example' });
    expect(pluginStepTarget({ name: 'get_plugin_result' }, { requestId: 'req_1' })).toEqual({ kind: 'request', requestId: 'req_1' });
    expect(accountsNamed(accounts, 'ALEX@acme.example')).toEqual([MAILBOX]);
    expect(accountsNamed(accounts, 'acme')).toEqual([LINKEDIN, LEADS_ONLY]);
    expect(accountsNamed(accounts, SALES_INBOX)).toEqual([SALES_INBOX]);
  });

  it("can't be told without plugin, without input, or from input cut short", () => {
    expect(pluginStepTarget({ name: 'run_plugin_api' }, { api: 'gmail.search', input: { query: 'invoice' } })).toEqual({ kind: 'unknown' });
    expect(pluginStepTarget({ name: 'run_plugin_api' }, undefined)).toEqual({ kind: 'unknown' });
    expect(pluginStepTarget({ name: 'run_plugin_api' }, { plugin: 'alex@acme.example', inputTruncated: true })).toEqual({ kind: 'unknown' });
    expect(pluginStepTarget({ name: 'get_plugin_result' }, { requestId: '  ' })).toEqual({ kind: 'unknown' });
  });

  it('works in no folder, whatever it names', () => {
    for (const name of ['list_plugins', 'find_plugin_apis', 'describe_plugin_api', 'run_plugin_api', 'get_plugin_result']) {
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
    event('step.started', { stepId: 's1', title: 'Search Gmail', tool, roots: [], pluginUses: [MAILBOX] }),
    event('plugin.used', { accounts: [MAILBOX] }),
    event('step.finished', { stepId: 's1', status: 'ok', summary: '3 invoices from Northwind' }),
    event('message.completed', { messageId: 'm1', text: 'Northwind sent 3 invoices this week.' }),
    event('approval.requested', {
      roots: [],
      pluginUses: [MAILBOX],
      approval: { id: 'a1', tool: 'run_plugin_api', title: 'Send this email to riley@northwind.example?', input: { api: 'gmail.send' }, plugin: { preview: { kind: 'email', body: 'Paid.' } }, status: 'pending' },
    }),
    event('run.finished', { status: 'finished', summary: 'Answered from 3 invoices.', changedFiles: [], conflicts: [] }),
  ];

  it("hides the call, and what follows it, from readers who couldn't use the account, naming it", () => {
    const view = new RunEventsView(folders, [ROOT], undefined, pluginReaderFor(accounts, sam));
    const [started, used, finished, message, card, end] = events().map((item) => view.view(item));
    expect(started!.data).toEqual({ stepId: 's1', hidden: true, plugin: 'alex@acme.example' });
    expect(used!.data).toEqual({});
    expect(finished!.data).toEqual({ stepId: 's1', status: 'ok', hidden: true, plugin: 'alex@acme.example' });
    expect(message!.data).toEqual({ messageId: 'm1', hidden: true, sources: [], dataSources: [], plugins: ['alex@acme.example'] });
    // A write card's preview goes with its title and input.
    expect(card!.data).toEqual({ approval: { id: 'a1', status: 'pending', hidden: true, sources: [], dataSources: [], plugins: ['alex@acme.example'] } });
    expect(end!.data).toMatchObject({ summary: null, hidden: true, plugins: ['alex@acme.example'] });
    expect(view.contentHidden()).toBe(true);
  });

  it('shows it all to the person whose account it is, without what the API recorded', () => {
    const view = new RunEventsView(folders, [ROOT], undefined, pluginReaderFor(accounts, alex));
    const [started, used, finished, message, card, end] = events().map((item) => view.view(item));
    expect(started!.data).toEqual({ stepId: 's1', title: 'Search Gmail', tool });
    expect(used!.data).toEqual({});
    expect(finished!.data).toEqual({ stepId: 's1', status: 'ok', summary: '3 invoices from Northwind' });
    expect(message!.data).toEqual({ messageId: 'm1', text: 'Northwind sent 3 invoices this week.' });
    expect(card!.data).toMatchObject({ approval: { title: 'Send this email to riley@northwind.example?', plugin: { preview: { kind: 'email' } } } });
    expect(end!.data).toMatchObject({ summary: 'Answered from 3 invoices.' });
    expect(view.contentHidden()).toBe(false);
  });

  it("marks a step whose account couldn't be told unplaced, and hides what follows by the call's own record", () => {
    const view = new RunEventsView(folders, [ROOT], undefined, pluginReaderFor(accounts, sam));
    // The step named no account: it counts every one Alex could use, his mailbox among them.
    const started = view.view(event('step.started', { stepId: 's2', title: 'Run a plugin API', tool, roots: [], pluginUses: [MAILBOX, LINKEDIN], unplaced: true }));
    expect(started.data).toEqual({ stepId: 's2', hidden: true, unplaced: true });
    // The call picked the LinkedIn page, which Sam can use too: what follows shows.
    view.view(event('plugin.used', { accounts: [LINKEDIN] }));
    expect(view.view(event('message.completed', { messageId: 'm2', text: 'Posted.' })).data).toEqual({ messageId: 'm2', text: 'Posted.' });
  });

  it('fails closed when it is given no accounts to check', () => {
    const view = new RunEventsView(folders, [ROOT]);
    view.view(event('plugin.used', { accounts: [LINKEDIN] }));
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
    { id: LINKEDIN, ownerKind: 'workspace', ownerUserId: null, entries: [{ rootId: GENERAL_ROOT, folder: null }] },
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
    expect(taskRunAccounts(taskAccounts, general, [ALEX, SAM])).toEqual([LINKEDIN]);
    expect(taskRunAccounts(taskAccounts, { rootId: SALES_ROOT, path: '/Sales/Leadership' }, [SAM])).toEqual([SALES_INBOX]);
  });

  it('uses nothing without members to check (a task with no team)', () => {
    expect(taskRunAccounts(taskAccounts, sales, [])).toEqual([]);
  });
});
