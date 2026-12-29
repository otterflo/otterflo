// App accounts in shared chats (contracts/chat-sharing.md, "Plugins"): what an agent read through
// an account is that account's. A reader sees a part that depends on one only when they could use
// the account themselves in a chat run of their own: someone's own account, only its person; a
// workspace account, the readers a whole-team entry reaches (General everyone, owners and admins
// every team). Worked out at every read. Framework-free.
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import { accountsNamed as namedAccounts } from '../../plugins/lib/account-names.js';
import { type EachPerson, eachPersonAllows } from '../../plugins/lib/team-plugins.js';
import { MAP_ROOTS_REF } from '../../workspace-map/lib/chat-scope.js';
import { OTTERFLO_SERVER } from './step-places.js';

/**
 * The plugin tools that reach an account: what they return is the account's, its rules included. The
 * others (list_plugins, find_plugin_apis, describe_plugin_api) read nothing from one, and like these
 * work in no folder (step-places.ts, PLUGIN_TOOL_ARGS).
 */
export const PLUGIN_CALL_TOOLS: ReadonlySet<string> = new Set(['run_plugin_api', 'get_plugin_result', 'change_plugin_rules']);

/** The step the API records for `plugin.used` in `run_roots` (`ref`). */
export const PLUGIN_USE_REF = 'plugin';

/**
 * The step the API records in `run_roots` (`ref`) for what a run read of the agents it started:
 * `run.woken` and a `get_helper_result` step count as using what they used (contracts/chat-sharing.md,
 * "Hidden parts").
 */
export const HELPER_USE_REF = 'helpers';

/**
 * The `run_roots` rows (as `rr`) whose accounts hide what follows them: a call's own record
 * (`plugin.used`), a write card's account, what a run read of the agents it started, and what the
 * run it carries on had used. A plugin step's own guess (every account, when its input didn't say)
 * hides only that step.
 */
export const ACCOUNT_USE_ROWS = `(rr."kind" = 'approval' OR rr."ref" IN ('${PLUGIN_USE_REF}', '${HELPER_USE_REF}', '${MAP_ROOTS_REF}'))`;

/** The name shown for an account that no longer exists. */
export const GONE_ACCOUNT = 'a removed account';

/** Whether a step's tool reaches an app account. */
export const isPluginCallTool = (tool: { name: string; server: string }) => tool.server === OTTERFLO_SERVER && PLUGIN_CALL_TOOLS.has(tool.name);

/** An account as the rule needs it: its handle, whose it is, and the teams its whole-team entries name. */
export interface AccountFacts {
  id: string;
  /** Its own name ("Sam's LinkedIn"): what people see, and what agents name it by first. */
  name: string;
  handle: string;
  ownerKind: 'workspace' | 'person';
  ownerUserId: string | null;
  /** Teams with an entry for their whole folder (a folder entry reaches no chat run). */
  teamIds: readonly string[];
  /** One of those teams is General: everyone in the workspace. */
  general: boolean;
}

/** A person as the rule needs them: their teams (General included) and whether they are an owner or admin. */
export interface PluginPerson {
  userId: string;
  manager: boolean;
  teamIds: ReadonlySet<string>;
}

/** One reader's view of a workspace's app accounts, as their teams and the accounts' entries are now. */
export interface PluginReader {
  /** Whether the reader could use the account in a chat run of their own. */
  canUse(accountId: string): boolean;
  /** The account's handle, for "Hidden: used hello@acme.example". */
  nameOf(accountId: string): string;
}

/** Whether a person could use an account in a chat run of theirs (contracts/plugins.md, "Who can use it"). */
export function personCanUse(account: AccountFacts, person: PluginPerson): boolean {
  if (account.ownerKind === 'person') return account.ownerUserId === person.userId;
  return account.general || (account.teamIds.length > 0 && (person.manager || account.teamIds.some((teamId) => person.teamIds.has(teamId))));
}

/** A reader of these accounts; `person` null when they are no longer a member of the workspace: they use none. */
export function pluginReaderFor(accounts: readonly AccountFacts[], person: PluginPerson | null): PluginReader {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  return {
    canUse: (accountId) => {
      const account = byId.get(accountId);
      return !!account && !!person && personCanUse(account, person);
    },
    nameOf: (accountId) => byId.get(accountId)?.name ?? GONE_ACCOUNT,
  };
}

/** An account as a task run's rule needs it: whose it is, and the places its entries name (a team's whole folder, or one folder in it). */
export interface TaskAccountFacts {
  id: string;
  ownerKind: 'workspace' | 'person';
  ownerUserId: string | null;
  /** The account's provider: a team may use it `each_person` (contracts/plugins.md, "Teamspace plugins"). */
  provider?: string;
  /** Each entry's team folder root, and for a folder entry its workspace path (`/Sales/Leads`); `folder` null: the whole team folder. */
  entries: ReadonlyArray<{ rootId: string; folder: string | null }>;
}

/**
 * The accounts a task run may use (contracts/plugins.md, "Task runs"): those every member of its
 * task's team could use in a run of their own on that task. Someone's own account: only when its
 * person is every member (a one-person team, the run's person counting whether or not they are in
 * it). A workspace account: when an entry reaches the task's folder, which is the same for every
 * member, as entries reach a task run by its folder, never by its person. `members` holds the
 * run's person and the team's members; none (no team) uses nothing. `eachPerson`: the providers the
 * task's team uses `each_person`, whose own accounts of the run's person join the set whatever the
 * team's size (contracts/plugins.md, "Teamspace plugins").
 */
export function taskRunAccounts(
  accounts: readonly TaskAccountFacts[],
  folder: { rootId: string; path: string },
  members: readonly string[],
  eachPerson: EachPerson | null = null,
): string[] {
  const people = new Set(members);
  if (!people.size) return [];
  return accounts
    .filter((account) =>
      account.ownerKind === 'person'
        ? (!!account.ownerUserId && people.size === 1 && people.has(account.ownerUserId)) ||
          // The task's team uses this provider `each_person`: the run's person's own account of it, and nobody else's.
          eachPersonAllows({ ownerKind: account.ownerKind, ownerUserId: account.ownerUserId, provider: account.provider ?? '' }, eachPerson)
        : account.entries.some((entry) => entry.rootId === folder.rootId && (entry.folder === null || isAtOrInside(folder.path, entry.folder))),
    )
    .map((account) => account.id);
}

/**
 * A reader of a task run's parts (contracts/plugins.md, "Task runs", "What people see"). Everyone
 * who sees a task run reaches its task's team, so workspace accounts hide nothing there; but owners
 * and admins outside a one-person team see its runs too, so what a run drew from **someone's own
 * account** shows only to that person. A task run records only someone's own accounts, and only
 * its person's (a one-person team), so an account removed since was its person's: they keep
 * seeing it, and nobody else does.
 */
export function taskRunPluginReader(accounts: readonly AccountFacts[], readerId: string, runPersonId: string): PluginReader {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  return {
    canUse: (accountId) => {
      const account = byId.get(accountId);
      if (!account) return readerId === runPersonId;
      return account.ownerKind === 'workspace' || account.ownerUserId === readerId;
    },
    nameOf: (accountId) => byId.get(accountId)?.name ?? GONE_ACCOUNT,
  };
}

/** The ids among `ids` of someone's own accounts, each once, in order. */
export function ownAccountsAmong(accounts: readonly Pick<AccountFacts, 'id' | 'ownerKind'>[], ids: readonly string[]): string[] {
  const own = new Set(accounts.filter((account) => account.ownerKind === 'person').map((account) => account.id));
  return [...new Set(ids.filter((id) => own.has(id)))];
}

/**
 * The accounts a task run's plugin step drew from that hide it (contracts/plugins.md, "Task
 * runs"): someone's own accounts only, among the run's set (`setIds`). Null when it hides nothing:
 * the set has no one's own account, or the step names a workspace account. When the step doesn't
 * say which account (`target` unknown, or a name or request that matches none of the set), every
 * own account of the set, `unplaced`.
 */
export function taskStepAccounts(
  accounts: readonly Pick<AccountFacts, 'id' | 'name' | 'handle' | 'ownerKind'>[],
  setIds: readonly string[],
  target: PluginStepTarget,
  requestAccount: string | null,
): { accounts: string[]; unplaced: boolean } | null {
  const inSet = accounts.filter((account) => setIds.includes(account.id));
  const own = ownAccountsAmong(inSet, setIds);
  if (!own.length) return null;
  const everything = { accounts: own, unplaced: true };
  const named = target.kind === 'plugin' ? accountsNamed(inSet, target.name) : target.kind === 'request' && requestAccount && setIds.includes(requestAccount) ? [requestAccount] : [];
  if (!named.length) return everything;
  const hiding = named.filter((id) => own.includes(id));
  return hiding.length ? { accounts: hiding, unplaced: false } : null;
}

/** A reader who can use no account: for code paths that were given no accounts (fail closed). */
export const USES_NO_PLUGINS: PluginReader = { canUse: () => false, nameOf: () => GONE_ACCOUNT };

/** The accounts a person could use now, by id. */
export function usableAccounts(accounts: readonly AccountFacts[], person: PluginPerson | null): string[] {
  return person ? accounts.filter((account) => personCanUse(account, person)).map((account) => account.id) : [];
}

/** Account ids from an event's stored data (`pluginUses`), each once; null when it has none on record. */
export function recordedAccounts(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))];
}

/** The accounts the reader can't use, each once, in order. */
export function hiddenAccounts(accounts: Iterable<string>, reader: PluginReader): string[] {
  const hidden: string[] = [];
  for (const id of accounts) if (!reader.canUse(id) && !hidden.includes(id)) hidden.push(id);
  return hidden;
}

/** The handles of these accounts, each once. */
export function accountNames(ids: readonly string[], reader: PluginReader): string[] {
  return [...new Set(ids.map((id) => reader.nameOf(id)))];
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** What a plugin tool's step names of its account: its name, handle or id (run_plugin_api, change_plugin_rules), a request (get_plugin_result), or nothing it can be told by. */
export type PluginStepTarget = { kind: 'plugin'; name: string } | { kind: 'request'; requestId: string } | { kind: 'unknown' };

/**
 * The account a step of one of PLUGIN_CALL_TOOLS names, from what the runner sent on
 * `step.started` (or a card's input). Anything it can't read is `unknown`: the step then counts
 * every account its person could use.
 */
export function pluginStepTarget(tool: { name: string }, input: unknown): PluginStepTarget {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { kind: 'unknown' };
  const args = input as Record<string, unknown>;
  if (args.inputTruncated === true) return { kind: 'unknown' };
  if (tool.name === 'get_plugin_result') {
    const requestId = text(args.requestId);
    return requestId ? { kind: 'request', requestId } : { kind: 'unknown' };
  }
  const name = text(args.plugin);
  return name ? { kind: 'plugin', name } : { kind: 'unknown' };
}

/** The accounts among `accounts` a `plugin` argument names, as run_plugin_api picks them: by name, then handle, then id. */
export function accountsNamed(accounts: readonly Pick<AccountFacts, 'id' | 'name' | 'handle'>[], name: string): string[] {
  return namedAccounts(accounts, name).map((account) => account.id);
}

/** A query on the database: a DataSource's or an EntityManager's `query`. */
export type RunQuery = (sql: string, params: unknown[]) => Promise<Array<Record<string, unknown>>>;

/**
 * Of these task runs, the ones whose summary and error `readerId` doesn't see (contracts/plugins.md,
 * "Task runs", "What people see"): a run that used someone's own account (a call picked it, its
 * `plugin.used`, or a write card was for it) shows them only to that person. What the reader may
 * see is `taskRunPluginReader`'s rule, as the run's events view applies it. For lists (the
 * workspace's runs, a task's activity), so one query for them all.
 */
export async function taskRunsHiddenFrom(query: RunQuery, readerId: string, runs: ReadonlyArray<{ id: string; kind: string; startedBy: string }>): Promise<Set<string>> {
  const tasks = runs.filter((run) => run.kind === 'task' && run.startedBy !== readerId);
  if (!tasks.length) return new Set();
  const rows = (await query(
    `SELECT DISTINCT rr."run_id", p."account", a."owner_kind", a."owner_user_id"
       FROM "run_roots" rr CROSS JOIN LATERAL unnest(rr."plugins") AS p("account")
       LEFT JOIN "plugin_accounts" a ON a."id" = p."account"
      WHERE rr."run_id" = ANY($1::uuid[]) AND ${ACCOUNT_USE_ROWS}`,
    [tasks.map((run) => run.id)],
  )) as Array<{ run_id: string; account: string; owner_kind: string | null; owner_user_id: string | null }>;
  const person = new Map(tasks.map((run) => [run.id, run.startedBy]));
  const hidden = new Set<string>();
  for (const row of rows) {
    const facts: AccountFacts[] = row.owner_kind
      ? [{ id: row.account, name: '', handle: '', ownerKind: row.owner_kind === 'person' ? 'person' : 'workspace', ownerUserId: row.owner_user_id, teamIds: [], general: false }]
      : [];
    if (!taskRunPluginReader(facts, readerId, person.get(row.run_id) ?? '').canUse(row.account)) hidden.add(row.run_id);
  }
  return hidden;
}
