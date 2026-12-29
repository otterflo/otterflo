import { describe, expect, it } from "vitest";
import {
  connectedApps,
  connectedCount,
  connectedGroups,
  connectedItems,
  itemActions,
  itemFacts,
  itemPlace,
  itemTag,
  itemTarget,
  openItemKey,
  ownItems,
  sharedWithEveryone,
  teamLogos,
  teamsWithRepos,
  weekWords,
  type ConnectedItem,
} from "../connected";
import { SERVERS } from "../custom/__tests__/fixtures";
import type { McpServerListItem } from "../custom/types";
import { CONNECTED, TEAM_IDS } from "../discover/fixtures";
import type { ConnectedRow, Plugin } from "../types";
import { GITHUB, POSTGRES } from "./fixtures";

const ALEX = "u-alex";
const GENERAL = "t-general";
const SALES = "t-sales";
const SUPPORT = "t-support";
const NAMES: Record<string, string> = { [GENERAL]: "General", [SALES]: "Sales", [SUPPORT]: "Support" };

const plugin = (id: string, extra: Partial<Plugin> & { teams?: string[] } = {}): Plugin => {
  const { teams, ...rest } = extra;
  return {
    id,
    kind: "account",
    provider: "slack",
    providerName: "Slack",
    group: "more",
    name: id,
    handle: null,
    owner: { kind: "workspace" },
    usedBy: teams ? teams.map((teamId) => ({ teamId, name: NAMES[teamId]!, folder: null })) : null,
    status: "connected",
    statusMessage: null,
    createdBy: { userId: ALEX, name: "Alex Morgan" },
    ...rest,
  } as Plugin;
};
const own = (id: string, userId: string, name: string, extra: Partial<Plugin> = {}) => plugin(id, { provider: "gmail", providerName: "Gmail", owner: { kind: "person", userId, name }, ...extra });
const used = (account: Plugin, extra: Partial<ConnectedRow> = {}): ConnectedRow =>
  ({
    provider: account.provider,
    providerName: account.providerName,
    kind: account.kind,
    who: { mode: "shared", account: { accountId: account.id, name: account.name, ownerName: null } },
    teams: [],
    allTeams: false,
    weekCalls: 0,
    status: "connected",
    answers: [],
    accountIds: [account.id],
    ...extra,
  }) as ConnectedRow;

const items = (plugins: Plugin[], options: { rows?: ConnectedRow[]; servers?: McpServerListItem[]; viewerId?: string } = {}) =>
  connectedItems({ plugins, rows: options.rows ?? [], servers: options.servers ?? [], viewerId: options.viewerId ?? ALEX, generalId: GENERAL });
const names = (list: readonly ConnectedItem[]) => list.map((item) => item.name);

const EVERYONES = plugin("Acme Slack", { teams: [GENERAL, SALES, SUPPORT] });
const SALES_ONLY = plugin("Acme HubSpot", { provider: "hubspot", providerName: "HubSpot", handle: "acme.example", teams: [SALES] });
const MINE = own("Alex's mail", ALEX, "Alex Morgan", { handle: "alex@acme.example" });
const SAMS = own("Sam's mail", "u-sam", "Sam Taylor", { handle: "sam@acme.example" });

describe("what everyone can use, and what is somebody's own", () => {
  it("puts an account under Shared with everyone when all of General can use it, and not one that only a team has", () => {
    const part = plugin("Part of General", { usedBy: [{ teamId: GENERAL, name: "General", folder: "/General/Finance" }] } as Partial<Plugin>);
    expect(names(sharedWithEveryone(items([EVERYONES, SALES_ONLY, part, MINE])))).toEqual(["Acme Slack"]);
    // The server says so itself when every folder is named one by one.
    expect(names(sharedWithEveryone(items([SALES_ONLY], { rows: [used(SALES_ONLY, { allTeams: true })] })))).toEqual(["Acme HubSpot"]);
    // GitHub is the workspace's: who works in which repository is up to its folder.
    expect(names(sharedWithEveryone(items([GITHUB])))).toEqual(["github.com/acme"]);
  });

  it("puts a person's own under Private and counts it as connected, and nobody else's", () => {
    const list = items([EVERYONES, MINE, SAMS]);
    expect(names(ownItems(list))).toEqual(["Alex's mail"]);
    expect(names(sharedWithEveryone(list))).toEqual(["Acme Slack"]);
    expect(connectedApps(list)).toBe(2);
    // Sam sees the same workspace the other way round.
    const sams = items([EVERYONES, MINE, SAMS], { viewerId: "u-sam" });
    expect(names(ownItems(sams))).toEqual(["Sam's mail"]);
  });

  it("leaves out a disconnected account, and keeps one that has to sign in again", () => {
    expect(names(items([plugin("Gone", { status: "disconnected" }), plugin("Again", { status: "needs_reconnect" })]))).toEqual(["Again"]);
  });

  it("counts apps, and the accounts only when there are more of them", () => {
    const list = items([EVERYONES, plugin("Customer Slack", { teams: [SUPPORT] }), SALES_ONLY, MINE, SAMS]);
    expect(connectedCount(list, null)).toBe("3 apps, 4 accounts");
    expect(connectedCount(list, SALES)).toBe("2 apps");
    expect(connectedCount(items([EVERYONES]), null)).toBe("1 app");
    expect(connectedCount(items([SAMS]), null)).toBeNull();
    // One that waits for an owner's yes works for nobody.
    expect(connectedApps(items([], { servers: SERVERS }))).toBe(2);
  });
});

describe("the logos on a team's box", () => {
  const mounted = teamsWithRepos([{ teamId: SUPPORT, status: "active" }, { teamId: SALES, status: "disconnected" }] as never);

  it("shows what the team has and not everyone, each app once, with its accounts", () => {
    const list = items([EVERYONES, SALES_ONLY, plugin("Second HubSpot", { provider: "hubspot", providerName: "HubSpot", teams: [SALES] }), MINE, GITHUB]);
    expect(teamLogos(SALES, list, mounted)).toEqual([{ provider: "hubspot", providerName: "HubSpot", group: "more", accounts: ["Acme HubSpot · acme.example", "Second HubSpot"] }]);
    expect(teamLogos(GENERAL, list, mounted)).toEqual([]);
  });

  it("shows GitHub where a repository is in the folder, a database in its team, and an app each person signs in to", () => {
    const list = items([GITHUB, { ...POSTGRES, usedBy: [{ teamId: SUPPORT, name: "Customer data", folder: null }] } as Plugin], {
      rows: [{ ...CONNECTED[0]!, teams: [{ teamId: SUPPORT, name: "Support" }], allTeams: true }],
    });
    expect(teamLogos(SUPPORT, list, mounted).map((logo) => logo.providerName)).toEqual(["GitHub", "Google Drive", "Postgres"]);
    expect(teamLogos(SALES, list, mounted)).toEqual([]);
  });

  it("shows a custom plugin with its folders, and not one that waits or is only somebody's", () => {
    const list = items([], { servers: SERVERS });
    expect(teamLogos(TEAM_IDS.studio, list, mounted).map((logo) => logo.providerName)).toEqual(["Acme CRM", "Studio Assets"]);
    expect(teamLogos(TEAM_IDS.general, list, mounted)).toEqual([]);
  });
});

describe("the Connected list", () => {
  it("has the workspace's, then this person's own, then whose own there are; what needs someone first, what nobody uses last", () => {
    const again = plugin("Zendesk", { provider: "zendesk", providerName: "Zendesk", status: "needs_reconnect", teams: [SUPPORT] });
    const quiet = plugin("A quiet one", { provider: "stripe", providerName: "Stripe", teams: [SALES] });
    const rows = [used(EVERYONES, { weekCalls: 96, allTeams: true }), used(SALES_ONLY, { weekCalls: 200 }), used(quiet, { status: "unused" }), used(again)];
    const groups = connectedGroups(items([EVERYONES, SALES_ONLY, quiet, again, MINE, SAMS], { rows }), null);
    expect(groups.map((group) => [group.title, names(group.items)])).toEqual([
      ["Shared with the team", ["Zendesk", "Acme HubSpot", "Acme Slack", "A quiet one"]],
      ["Only you", ["Alex's mail"]],
      ["Other people's own", ["Sam's mail"]],
    ]);
  });

  it("shows one team folder's, then what everyone has, and nobody's own", () => {
    const groups = connectedGroups(items([EVERYONES, SALES_ONLY, plugin("Customer Slack", { teams: [SUPPORT] }), MINE, SAMS]), { id: SALES, name: "Sales" });
    expect(groups.map((group) => [group.title, names(group.items)])).toEqual([
      ["Sales", ["Acme HubSpot"]],
      ["Shared with everyone", ["Acme Slack"]],
    ]);
  });

  it("finds by name, by handle, by app, by team folder and by what the app does", () => {
    const mailbox = plugin("Support inbox", { provider: "imap", providerName: "Email (IMAP)", group: "email", teams: [SUPPORT] });
    const list = items([EVERYONES, SALES_ONLY, MINE, mailbox], { rows: [used(SALES_ONLY, { teams: [{ teamId: SALES, name: "Sales" }] })] });
    const found = (query: string) => connectedGroups(list, null, query).flatMap((group) => names(group.items));
    expect(found("alex@acme")).toEqual(["Alex's mail"]);
    expect(found("hubspot")).toEqual(["Acme HubSpot"]);
    expect(found("sales")).toEqual(["Acme HubSpot"]);
    expect(found("email arrives")).toEqual(["Support inbox"]);
    expect(found("nothing like it")).toEqual([]);
  });
});

describe("a row's words", () => {
  const one = (account: Plugin, row?: Partial<ConnectedRow>, viewerId = ALEX) => items([account], { rows: row ? [used(account, row)] : [], viewerId })[0]!;

  it("says what the name doesn't, then who connected it, and no more than two things", () => {
    expect(itemFacts(one(EVERYONES), ALEX)).toEqual(["Connected by you"]);
    expect(itemFacts(one(EVERYONES), "u-sam")).toEqual(["Connected by Alex Morgan"]);
    expect(itemFacts(one(SALES_ONLY), ALEX)).toEqual(["acme.example", "Connected by you"]);
    expect(itemFacts(one(plugin("Sales mail", { provider: "gmail", providerName: "Gmail", handle: "sales@acme.example" })), ALEX)).toEqual(["Gmail", "sales@acme.example"]);
    expect(itemFacts(one(MINE), ALEX)).toEqual(["Gmail", "alex@acme.example"]);
  });

  it("says of somebody else's own only which app it is and whose", () => {
    expect(itemFacts(one(SAMS), ALEX)).toEqual(["Gmail", "Sam Taylor"]);
    expect(itemActions(one(SAMS), true)).toEqual({ ask: false, remind: false, remove: false, disconnect: true });
    expect(itemActions(one(SAMS), false).disconnect).toBe(false);
  });

  it("counts the week where it is counted", () => {
    expect(weekWords(one(EVERYONES, { weekCalls: 1204 }))).toBe("1,204 this week");
    expect(weekWords(one(EVERYONES, { weekCalls: 0 }))).toBe("None this week");
    expect(weekWords(one(EVERYONES, { status: "unused" }))).toBe("Not used");
    expect(weekWords(one(MINE))).toBeUndefined();
    expect(weekWords(items([GITHUB], { rows: [used(GITHUB)] })[0]!)).toBeUndefined();
  });

  it("names its team folders, or everyone", () => {
    expect(itemPlace(one(EVERYONES))).toEqual({ name: "Everyone", teamId: null, everyone: true });
    expect(itemPlace(one(SALES_ONLY))).toEqual({ name: "Sales", teamId: SALES, everyone: false });
    expect(itemPlace(one(plugin("Two", { teams: [SALES, SUPPORT] })))).toEqual({ name: "Sales and Support", teamId: null, everyone: false });
    expect(itemPlace(one(plugin("None yet")))).toBeNull();
    expect(itemPlace(one(MINE))).toBeNull();
  });

  it("says how it stands only when there is something to say: red for a person to do, gray for what rests", () => {
    const tag = (status: string, account = EVERYONES) => itemTag(one({ ...account, status } as Plugin), true);
    expect(tag("connected")).toBeNull();
    expect(tag("needs_reconnect")).toMatchObject({ tone: "red", label: "Sign in again" });
    expect(tag("unreachable", POSTGRES)).toMatchObject({ tone: "red", label: "Can't reach it" });
    expect(tag("suspended", GITHUB)).toMatchObject({ tone: "red", label: "Suspended" });
    expect(tag("paused")).toMatchObject({ tone: "gray", label: "Paused" });
  });

  it("asks people to sign in again where each has their own, and lets owners and admins remind them", () => {
    const [drive] = items([], { rows: [CONNECTED[0]!] });
    expect(itemTag(drive!, true)).toEqual({ tone: "red", label: "3 need to sign in again" });
    expect(itemFacts(drive!, ALEX)).toEqual(["Each person signs in, 6 did"]);
    expect(itemActions(drive!, true)).toEqual({ ask: false, remind: true, remove: false, disconnect: false });
    expect(itemActions(drive!, false).remind).toBe(false);
  });

  it("lets owners and admins remove what nobody used in 30 days, and nothing that is used", () => {
    expect(itemActions(one(SALES_ONLY, { status: "unused" }), true).remove).toBe(true);
    expect(itemActions(one(SALES_ONLY, { status: "unused" }), false).remove).toBe(false);
    expect(itemActions(one(SALES_ONLY, { weekCalls: 4 }), true).remove).toBe(false);
  });

  it("says of a custom plugin whom it waits for", () => {
    const list = items([], { servers: SERVERS });
    const of = (name: string) => list.find((item) => item.name === name)!;
    expect(itemTag(of("Acme CRM"), true)).toMatchObject({ tone: "blue", label: "2 tools changed" });
    expect(itemTag(of("Weather Desk"), true)).toEqual({ tone: "amber", label: "Waiting for you" });
    expect(itemTag(of("Weather Desk"), false)).toMatchObject({ tone: "gray", label: "Waiting for approval" });
    expect(itemTag(of("Studio Assets"), true)).toBeNull();
  });
});

describe("whose page is open", () => {
  const second = plugin("Customer Slack", { teams: [SUPPORT] });
  const list = items([EVERYONES, second, MINE, GITHUB, POSTGRES], { rows: [CONNECTED[0]!], servers: SERVERS });
  const open = (rest: string, account?: string) => openItemKey(rest, { account }, list, ALEX);

  it("knows an account by its app's page, the first one when the address names none", () => {
    expect(open("/plugins/discover/slack", second.id)).toBe("account:Customer Slack");
    expect(open("/plugins/discover/slack")).toBe("account:Acme Slack");
    expect(open("/plugins/discover/google-drive")).toBe("each:google-drive");
    expect(open("/plugins/discover/figma")).toBeNull();
  });

  it("knows GitHub, a database and a custom plugin by theirs, and no other page", () => {
    expect(open("/plugins/github")).toBe("github:gh-1");
    expect(open(`/plugins/custom/acme-crm-${SERVERS[0]!.id.replaceAll("-", "")}`)).toBe(`custom:${SERVERS[0]!.id}`);
    for (const page of ["/plugins", "/plugins/policy", "/plugins/skills", "/plugins/custom/new", "/home"]) expect(open(page)).toBeNull();
  });

  it("leads each to its page", () => {
    const target = (key: string) => itemTarget(list.find((item) => item.key === key)!);
    expect(target("account:Customer Slack")).toEqual({ to: "/w/$workspace/plugins/discover/$provider", params: { provider: "slack" }, search: { account: "Customer Slack" } });
    expect(target("each:google-drive")).toMatchObject({ params: { provider: "google-drive" } });
    expect(target("github:gh-1").to).toBe("/w/$workspace/plugins/github");
  });
});
