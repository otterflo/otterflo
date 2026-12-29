import type { TagTone } from "@otterflo/ui/components/tag";
import type { RepoMount } from "@/features/github/types";
import { at, idFromSlug, type Target } from "@/lib/links";
import { customKey, serverMatches } from "./custom/tools";
import type { McpServerListItem } from "./custom/types";
import { rulesAccounts } from "./discover/app-rules";
import { andList, answersLine, connectedMatches } from "./discover/marketplace";
import { type AppSearch, discoverAt } from "./discover/routes";
import { pluginMatches } from "./home";
import { accountLabel, distinctPlugins, isConnected, type StripPlugin } from "./panel-groups";
import type { ConnectedRow, Plugin } from "./types";

/*
 * What is connected, as the side panel and the Connected list show it: accounts, GitHub, databases, apps
 * that everyone signs in to themselves, and custom plugins, all as one kind of line. Two answers of the
 * server make it: the plugins this person can see, and how the workspace's are used. Plain, for the tests.
 */

interface Common {
  key: string;
  /** Its logo: the provider, or `mcp:<id>` for a custom plugin. */
  provider: string;
  providerName: string;
  group?: Plugin["group"];
  /** What people call it: the account's own name, or the app's when each person has their own. */
  name: string;
  /** The workspace's, this person's own, or somebody else's own (owners and admins see that there is one). */
  owner: "workspace" | "yours" | "theirs";
  teams: ReadonlyArray<{ teamId: string; name: string }>;
  /** Everyone in the workspace can use it. */
  everyone: boolean;
  /** How the workspace's is used. Null for a person's own, and until it is known. */
  row: ConnectedRow | null;
}

export type ConnectedItem =
  | (Common & { kind: "account" | "github" | "database"; plugin: Plugin })
  | (Common & { kind: "each_person"; row: EachPersonRow })
  | (Common & { kind: "custom"; server: McpServerListItem });

type EachPersonRow = ConnectedRow & { who: Extract<ConnectedRow["who"], { mode: "each_person" }> };

const isEachPerson = (row: ConnectedRow): row is EachPersonRow => row.who.mode === "each_person";

const byName = (a: ConnectedItem, b: ConnectedItem) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key);

/** General, whole, reaches everyone: every member is in it. */
const reachesEveryone = (usedBy: Plugin["usedBy"], generalId: string | null) => Boolean(generalId && usedBy?.some((entry) => entry.teamId === generalId && !entry.folder));

const teamsOf = (usedBy: Plugin["usedBy"]) => [...new Map((usedBy ?? []).map(({ teamId, name }) => [teamId, { teamId, name }])).values()];

/**
 * Everything connected, by name. A disconnected account isn't in it. `rows` leaves out an account of the
 * workspace when some team uses that app with everyone's own: it is in `plugins`, so it is here.
 */
export function connectedItems({
  plugins,
  rows,
  servers,
  viewerId,
  generalId,
}: {
  plugins: readonly Plugin[];
  rows: readonly ConnectedRow[];
  servers: readonly McpServerListItem[];
  viewerId: string;
  /** The team folder everyone is in. */
  generalId: string | null;
}): ConnectedItem[] {
  const rowOf = new Map(rows.flatMap((row) => (row.who.mode === "shared" ? [[row.who.account.accountId, row] as const] : [])));
  const items: ConnectedItem[] = [];
  for (const plugin of plugins) {
    if (!isConnected(plugin)) continue;
    const row = rowOf.get(plugin.id) ?? null;
    items.push({
      key: `${plugin.kind}:${plugin.id}`,
      kind: plugin.kind,
      provider: plugin.provider,
      providerName: plugin.providerName,
      group: plugin.group,
      name: plugin.name,
      owner: plugin.owner.kind === "workspace" ? "workspace" : plugin.owner.userId === viewerId ? "yours" : "theirs",
      teams: teamsOf(plugin.usedBy),
      everyone: plugin.kind === "github" || (plugin.owner.kind === "workspace" && (row?.allTeams ?? reachesEveryone(plugin.usedBy, generalId))),
      row,
      plugin,
    });
  }
  for (const row of rows.filter(isEachPerson)) {
    items.push({
      key: `each:${row.provider}`,
      kind: "each_person",
      provider: row.provider,
      providerName: row.providerName,
      name: row.providerName,
      owner: "workspace",
      teams: row.teams,
      everyone: row.allTeams,
      row,
    });
  }
  for (const server of servers) {
    const own = server.sharing === "only_me";
    items.push({
      key: `custom:${server.id}`,
      kind: "custom",
      provider: customKey(server.id),
      providerName: server.name,
      group: "more",
      name: server.name,
      owner: !own ? "workspace" : (server.ownerUserId ?? server.createdBy?.userId) === viewerId ? "yours" : "theirs",
      teams: own ? [] : teamsOf(server.usedBy),
      everyone: !own && reachesEveryone(server.usedBy, generalId),
      row: null,
      server,
    });
  }
  return items.sort(byName);
}

/** On, so agents can use it: a custom plugin that waits for an owner, or was declined, isn't. */
const isOn = (item: ConnectedItem) => item.kind !== "custom" || item.server.status === "active";

/** Agents working in this team folder can use it: it is the team's, or everyone's. */
const inTeam = (item: ConnectedItem, teamId: string) => item.owner === "workspace" && (item.everyone || item.teams.some((team) => team.teamId === teamId));

/** How many different apps this person has here. What only somebody else has isn't theirs to count. */
export function connectedApps(items: readonly ConnectedItem[]): number {
  return new Set(items.filter((item) => item.owner !== "theirs" && isOn(item)).map((item) => item.provider)).size;
}

const some = (count: number, one: string, more: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : more}`;

/** "5 apps, 8 accounts" beside the page's name, of all or of what one team folder can use. One account each is no second number, and none is no number. */
export function connectedCount(items: readonly ConnectedItem[], teamId: string | null): string | null {
  const here = items.filter((item) => item.owner !== "theirs" && isOn(item) && (teamId === null || inTeam(item, teamId)));
  const apps = connectedApps(here);
  if (apps === 0) return null;
  return here.length > apps ? `${some(apps, "app", "apps")}, ${some(here.length, "account", "accounts")}` : some(apps, "app", "apps");
}

/** "Shared with everyone" in the side panel: a row for each account, by its own name. */
export function sharedWithEveryone(items: readonly ConnectedItem[]): ConnectedItem[] {
  return items.filter((item) => item.owner === "workspace" && item.everyone && item.kind !== "each_person" && isOn(item));
}

/** "Private" in the side panel: this person's own. */
export function ownItems(items: readonly ConnectedItem[]): ConnectedItem[] {
  return items.filter((item) => item.owner === "yours" && isOn(item));
}

/** The team folders with a repository in them. */
export function teamsWithRepos(mounts: ReadonlyArray<Pick<RepoMount, "teamId" | "status">>): ReadonlySet<string> {
  return new Set(mounts.filter((mount) => mount.status !== "disconnected").map((mount) => mount.teamId));
}

/**
 * The logos on a team's box: what the team has and not everyone. What everyone has stands under "Shared
 * with everyone". GitHub is everyone's too, and is on the box of a team that has one of its repositories.
 */
export function teamLogos(teamId: string, items: readonly ConnectedItem[], repoTeams: ReadonlySet<string>): StripPlugin[] {
  const here = items.filter((item) => {
    if (item.kind === "github") return repoTeams.has(teamId);
    if (item.owner !== "workspace" || !isOn(item)) return false;
    return item.teams.some((team) => team.teamId === teamId) && (!item.everyone || item.kind === "each_person");
  });
  return distinctPlugins(
    here
      .map((item) => ({
        provider: item.provider,
        providerName: item.providerName,
        group: item.group ?? "more",
        ...(item.kind === "each_person" ? { mode: "each_person" as const } : {}),
        accounts: "plugin" in item ? [accountLabel(item.plugin)] : [],
      }))
      .sort((a, b) => a.providerName.localeCompare(b.providerName)),
  );
}

// The Connected list -----------------------------------------------------------------------------

export interface ConnectedGroup {
  id: "team" | "everyone" | "workspace" | "yours" | "theirs";
  title: string;
  items: ConnectedItem[];
}

const attention = (item: ConnectedItem) => itemTag(item, true)?.tone === "red";

/** What needs a person first, then what is used most, then the rest by name. What nobody uses is last. */
function mostUsedFirst(items: readonly ConnectedItem[]): ConnectedItem[] {
  const rank = (item: ConnectedItem) => (attention(item) ? 0 : isUnused(item) ? 2 : 1);
  return [...items].sort((a, b) => rank(a) - rank(b) || (b.row?.weekCalls ?? 0) - (a.row?.weekCalls ?? 0) || byName(a, b));
}

/**
 * The list's parts. All of it: what the workspace has, this person's own under "Only you", and, for owners
 * and admins, whose own accounts there are. In one team folder: what it has, then what everyone has.
 */
export function connectedGroups(items: readonly ConnectedItem[], team: { id: string; name: string } | null, query = ""): ConnectedGroup[] {
  const found = mostUsedFirst(items.filter((item) => itemMatches(item, query)));
  const of = (owner: ConnectedItem["owner"]) => found.filter((item) => item.owner === owner);
  const groups: ConnectedGroup[] = team
    ? [
        { id: "team", title: team.name, items: of("workspace").filter((item) => !item.everyone && item.teams.some(({ teamId }) => teamId === team.id)) },
        { id: "everyone", title: "Shared with everyone", items: of("workspace").filter((item) => item.everyone) },
      ]
    : [
        { id: "workspace", title: "Shared with the team", items: of("workspace") },
        { id: "yours", title: "Only you", items: of("yours") },
        { id: "theirs", title: "Other people's own", items: of("theirs") },
      ];
  return groups.filter((group) => group.items.length > 0);
}

export function itemMatches(item: ConnectedItem, query: string): boolean {
  if (item.kind === "custom") return serverMatches(item.server, query);
  if (item.kind === "each_person") return connectedMatches(item.row, query);
  // By its team folders too, and by what it can do: "email arrives" finds a mailbox.
  return pluginMatches(item.plugin, query) || (item.row !== null && connectedMatches(item.row, query));
}

/** Where a row leads. */
export function itemTarget(item: ConnectedItem): Target & { search?: AppSearch } {
  if (item.kind === "custom") return at.customPlugin(item.server);
  if (item.kind === "each_person") return discoverAt.app(item.provider);
  if (item.kind === "github") return at.githubPlugin();
  if (item.kind === "database") return at.database(item.plugin);
  return { ...discoverAt.app(item.provider), search: { account: item.plugin.id } };
}

export interface ItemTag {
  tone: TagTone;
  label: string;
  /** More, in the tooltip. */
  title?: string;
}

/** Nobody used it in 30 days. */
export const isUnused = (item: ConnectedItem) => item.row?.status === "unused";

/** How it stands, when there is something to say. That it works is no news. */
export function itemTag(item: ConnectedItem, manage: boolean): ItemTag | null {
  if (item.kind === "custom") return serverTag(item.server, manage);
  if (item.kind === "each_person") {
    const again = item.row.who.needSignIn;
    if (again > 0) return { tone: "red", label: `${again} ${again === 1 ? "needs" : "need"} to sign in again` };
  } else {
    const { status, statusMessage } = item.plugin;
    if (status === "needs_reconnect") return { tone: "red", label: "Sign in again", title: statusMessage ?? undefined };
    if (status === "suspended") return { tone: "red", label: "Suspended", title: "Suspended on GitHub" };
    if (status === "refused" || status === "unreachable") return { tone: "red", label: "Can't reach it", title: statusMessage ?? undefined };
    if (status === "paused") return { tone: "gray", label: "Paused", title: `${item.providerName} isn't allowed in this workspace now` };
  }
  return null;
}

export function serverTag(server: McpServerListItem, manage: boolean): ItemTag | null {
  if (server.status === "pending_approval") return manage ? { tone: "amber", label: "Waiting for you" } : { tone: "gray", label: "Waiting for approval", title: "An owner or admin has to approve it" };
  if (server.status === "declined") return { tone: "gray", label: "Declined" };
  const changed = server.pendingCount ?? 0;
  if (changed > 0) return { tone: "blue", label: `${changed} ${changed === 1 ? "tool" : "tools"} changed`, title: "Off until an owner or admin has looked" };
  return server.auth === "none" || server.connected ? null : { tone: "gray", label: "Not signed in" };
}

/** Whether an account's name says this already: "Acme Slack" says Slack, and that it is acme's. */
export const nameSays = (name: string, word: string) => name.toLowerCase().includes(word.toLowerCase());

/** "Gmail", "support@acme.example": what an account's own name doesn't say. */
export function unsaid(plugin: Pick<Plugin, "name" | "providerName" | "handle">): string[] {
  return [plugin.providerName, plugin.handle ?? ""].filter((word) => word && !nameSays(plugin.name, word));
}

/** "Connected by you", "Connected by Riley Moore". */
export function connectedBy(by: { userId: string; name: string } | null | undefined, viewerId: string): string | null {
  return by ? `Connected by ${by.userId === viewerId ? "you" : by.name}` : null;
}

/** A row's second line, two facts at most: what its name and its logo don't say, then who connected it. */
export function itemFacts(item: ConnectedItem, viewerId: string): string[] {
  const facts = (): Array<string | null> => {
    if (item.kind === "custom") {
      const { toolCount, sharing, connections, createdBy } = item.server;
      return [
        toolCount === undefined ? null : some(toolCount, "tool", "tools"),
        sharing === "each_person" ? `Each person signs in${connections ? `, ${connections} did` : ""}` : null,
        item.owner === "yours" ? null : createdBy ? `Added by ${createdBy.userId === viewerId ? "you" : createdBy.name}` : null,
      ];
    }
    if (item.kind === "each_person") return [`Each person signs in, ${item.row.who.signedIn} did`, answersLine(item.row)];
    const { plugin, owner } = item;
    // Whose it is, and which app. How it is called there is theirs.
    if (owner === "theirs") return [nameSays(plugin.name, plugin.providerName) ? null : plugin.providerName, plugin.owner.kind === "person" ? plugin.owner.name : null];
    return [...unsaid(plugin), item.row ? answersLine(item.row) : null, owner === "workspace" ? connectedBy(plugin.createdBy, viewerId) : null];
  };
  return facts()
    .filter((fact): fact is string => Boolean(fact))
    .slice(0, 2);
}

/** "41 this week", "Not used" in 30 days. Nothing where nobody counts: a person's own, GitHub, a database, a custom plugin. */
export function weekWords(item: ConnectedItem): string | undefined {
  if (!item.row || item.kind === "github" || item.kind === "database") return undefined;
  if (isUnused(item)) return "Not used";
  return item.row.weekCalls === 0 ? "None this week" : `${item.row.weekCalls.toLocaleString("en-US")} this week`;
}

/** The team folders a row names: one, several, or everyone. Null for one that has none, or is a person's own. */
export function itemPlace(item: ConnectedItem): { name: string; teamId: string | null; everyone: boolean } | null {
  if (item.owner !== "workspace") return null;
  if (item.everyone) return { name: "Everyone", teamId: null, everyone: true };
  if (item.teams.length === 0) return null;
  return { name: andList(item.teams.map((team) => team.name)), teamId: item.teams.length === 1 ? item.teams[0]!.teamId : null, everyone: false };
}

/** What a person can do about a row, besides opening it. */
export function itemActions(item: ConnectedItem, manage: boolean): { ask: boolean; remind: boolean; remove: boolean; disconnect: boolean } {
  const account = item.kind === "account";
  return {
    // An agent can be told about an account and a database. It knows nothing of a row for somebody else's own.
    ask: (account || item.kind === "database") && item.owner !== "theirs",
    remind: manage && item.kind === "each_person" && item.row.who.needSignIn > 0,
    remove: manage && account && item.owner === "workspace" && isUnused(item),
    disconnect: manage && account && item.owner === "theirs",
  };
}

// The side panel's place ---------------------------------------------------------------------------

/**
 * Whose page is open, by its address: the item's key, or null on a page that is no connected thing's. An
 * app's page without `?account=` shows the first account, as the page itself does.
 */
export function openItemKey(rest: string, search: { account?: unknown }, items: readonly ConnectedItem[], viewerId: string): string | null {
  const [, section, ...parts] = rest.split("/");
  if (section !== "plugins" || !parts[0]) return null;
  const has = (key: string) => (items.some((item) => item.key === key) ? key : null);
  if (parts[0] === "github") return items.find((item) => item.kind === "github")?.key ?? null;
  // An account's own address, on its way to its app's page.
  if (parts[0] === "accounts") return has(`account:${idFromSlug(parts[1])}`);
  if (parts[0] === "custom") return has(`custom:${idFromSlug(parts[1])}`);
  if (parts[0] === "discover" && parts[1]) {
    const accounts = rulesAccounts(items.flatMap((item) => ("plugin" in item ? [item.plugin] : [])), parts[1], viewerId);
    const shown = accounts.find((account) => account.id === search.account) ?? accounts[0];
    return shown ? `account:${shown.id}` : has(`each:${parts[1]}`);
  }
  return has(`database:${idFromSlug(parts[0])}`);
}
