// App accounts in shared chats (contracts/chat-sharing.md, "Plugins"): what an agent read through
// an account is that account's. A reader sees a part that depends on one only when they could use
// the account themselves in a chat run of their own: someone's own account, only its person; a
// workspace account, the readers a whole-team entry reaches (General everyone, owners and admins
// every team). Worked out at every read. Framework-free.
import { OTTERFLO_SERVER } from './step-places.js';

/**
 * The plugin tools that reach an account: what they return is the account's. The others
 * (list_plugins, find_plugin_apis, describe_plugin_api) read nothing from one, and like these work
 * in no folder (step-places.ts, PLUGIN_TOOL_ARGS).
 */
export const PLUGIN_CALL_TOOLS: ReadonlySet<string> = new Set(['run_plugin_api', 'get_plugin_result']);

/** The step the API records for `plugin.used` in `run_roots` (`ref`). */
export const PLUGIN_USE_REF = 'plugin';

/** The name shown for an account that no longer exists. */
export const GONE_ACCOUNT = 'a removed account';

/** Whether a step's tool reaches an app account. */
export const isPluginCallTool = (tool: { name: string; server: string }) => tool.server === OTTERFLO_SERVER && PLUGIN_CALL_TOOLS.has(tool.name);

/** An account as the rule needs it: its handle, whose it is, and the teams its whole-team entries name. */
export interface AccountFacts {
  id: string;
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
    nameOf: (accountId) => byId.get(accountId)?.handle ?? GONE_ACCOUNT,
  };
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

/** What a plugin tool's step names of its account: an id or a handle (run_plugin_api), a request (get_plugin_result), or nothing it can be told by. */
export type PluginStepTarget = { kind: 'plugin'; name: string } | { kind: 'request'; requestId: string } | { kind: 'unknown' };

/**
 * The account a `run_plugin_api` or `get_plugin_result` step names, from what the runner sent on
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

/** The accounts among `accounts` a `plugin` argument names: by id, or by handle in any case with `@` optional. */
export function accountsNamed(accounts: readonly Pick<AccountFacts, 'id' | 'handle'>[], name: string): string[] {
  const given = name.trim();
  const wanted = given.replace(/^@/, '').toLowerCase();
  return accounts.filter((account) => account.id === given || account.handle.replace(/^@/, '').toLowerCase() === wanted).map((account) => account.id);
}
