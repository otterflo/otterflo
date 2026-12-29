import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, ALEX, appAt, GLOBEX, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { settingsKeys } from "@/features/settings/api";
import { taskKeys } from "@/features/tasks/queries";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { withRules } from "../abilities";
import { AccountView, type AccountViewProps } from "../account-page";
import { pluginKeys } from "../api";
import type { Account, LatelyItem, PluginCatalog, Rule } from "../types";
import { CATALOG, HELLO_ACCOUNT, LATELY, SLACK_ACCOUNT, TEAMS } from "./fixtures";

/*
 * An account's page: as an owner of the workspace gets it (Acme), and as a member does (Blue Fern).
 */

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children, "aria-label": label }: { className?: string; children: ReactNode; "aria-label"?: string }) => createElement("a", { href: "#", className, "aria-label": label }, children),
}));

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const GENERAL = { id: "t-general", name: "General" };
const teams = [GENERAL, ...Object.values(TEAMS)].map(
  (team, index) => ({ ...team, key: team.name.slice(0, 3).toUpperCase(), color: "indigo", icon: "home", rootId: `root-${index}`, isGeneral: team === GENERAL, memberCount: 3, isMember: true }) as Team,
);
const rulesFor = (rule: "allowed" | "ask" | "off") => ({
  workspace: [],
  personal: [],
  defaults: "",
  tools: [{ tool: "run_plugin_api", title: "Run a plugin API", source: "otterflo", readOnly: false, group: { id: "plugins", title: "Use plugins" }, default: rule, takes: ["allowed", "ask", "off"] }],
});

interface Shown {
  who?: "owner" | "member";
  items?: LatelyItem[];
  every?: "allowed" | "ask" | "off";
  catalog?: PluginCatalog;
  props?: Partial<AccountViewProps>;
}

async function page(account: Account, { who = "owner", items = [], every = "allowed", catalog = CATALOG, props = {} }: Shown = {}): Promise<string> {
  const workspace = who === "owner" ? ACME : GLOBEX;
  const app = await appAt(`/w/${who === "owner" ? "acme" : "blue-fern"}/plugins/discover/${account.provider}?account=${account.id}`);
  app.queryClient.setQueryData(queryKeys.teams(workspace), teams);
  app.queryClient.setQueryData(taskKeys.projects(workspace), []);
  app.queryClient.setQueryData(settingsKeys.toolRules(workspace), rulesFor(every));
  app.queryClient.setQueryData(pluginKeys.catalog(workspace), catalog);
  app.queryClient.setQueryData(pluginKeys.activity(workspace, account.id), { pages: [{ plugins: [], items, next: null }], pageParams: [null] });
  return app.drawn(createElement(AccountView, { account, accounts: [account], app: undefined, another: [], request: null, onAsk: () => undefined, ...props }));
}

const words = (html: string) => html.replace(/<[^>]*>/g, "\n").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").split(/\n+/).map((each) => each.trim()).filter(Boolean);
/** The rule that stands beside each thing an agent can do. */
const rulesShown = (html: string) =>
  Object.fromEntries([...html.matchAll(/data-rule="([^"]+)"([\s\S]*?)(?=data-rule="|<\/section>)/g)].map(([, id, row]) => [id, words(`<${row}`).filter((each) => /^(Always allow|Allow in Auto|Ask first|Blocked)$/.test(each)).join(" ")]));
const having = (rules: Record<string, Rule>, apiRules: Record<string, Rule> = {}) => withRules(SLACK_ACCOUNT, { rules, apiRules });

describe("an account's page", () => {
  it("says whose it is and who can use it, once each", async () => {
    const said = words(await page(HELLO_ACCOUNT, { items: LATELY }));
    expect(said).toEqual(expect.arrayContaining(["Acme support inbox", "hello@acme.example", "Connected by Dana Brooks", "Used by 2 team folders", "What agents can do", "Lately", "More to connect", "Who can use it", "Details"]));
    // All is well: nothing says so.
    expect(said).not.toContain("Connected");
    expect(said.filter((each) => each === "Used by 2 team folders")).toHaveLength(1);
  });

  it("has a row for each kind of action, in the four words that every rule has", async () => {
    // Drafts that nobody set a rule for run in Auto only, whatever the answer calls that.
    expect(rulesShown(await page(SLACK_ACCOUNT))).toEqual({ read: "Always allow", draft: "Allow in Auto", post: "Ask first" });
    expect(rulesShown(await page(having({ draft: "allowed", post: "off" })))).toEqual({ read: "Always allow", draft: "Always allow", post: "Blocked" });
    expect(words(await page(having({}, { "slack.post": "off" })))).toContain("1 tool differs");
  });

  it("says what the workspace holds, and shows the rule that counts", async () => {
    const lock = { kind: "lock" as const, rule: "off" as const };
    const floor = { kind: "floor" as const, rule: "ask" as const };
    const always = having({ post: "allowed" });
    const held = (kind: string, policy: typeof lock | typeof floor): Account => ({ ...always, abilities: always.abilities.map((ability) => (ability.id === kind ? { ...ability, policy } : ability)) });
    const locked = await page(held("post", lock));
    expect(rulesShown(locked)).toMatchObject({ post: "Blocked" });
    expect(locked).toContain("Locked by your workspace");
    const floored = await page(held("post", floor));
    // The account says "Always allow", the workspace at least "Ask first".
    expect(rulesShown(floored)).toMatchObject({ post: "Ask first" });
    expect(floored).toContain("At least Ask first");
  });

  it("lets a member read the rules and change none of it", async () => {
    const mine = await page(SLACK_ACCOUNT);
    expect(mine).toContain('aria-label="Post and reply: Ask first"');
    const html = await page({ ...SLACK_ACCOUNT, canManage: false }, { who: "member" });
    expect(rulesShown(html)).toEqual({ read: "Always allow", draft: "Allow in Auto", post: "Ask first" });
    expect(html).not.toContain('aria-label="Post and reply: Ask first"');
    expect(words(html)).toContain("Used by Support");
    expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Used by Support/);
  });

  it("says when the rule for every plugin holds back more than these do", async () => {
    expect(words(await page(SLACK_ACCOUNT)).join(" ")).not.toContain("for every plugin");
    expect(words(await page(SLACK_ACCOUNT, { every: "ask" })).join(" ")).toContain("All of these ask first for now: that is your workspace’s rule for every plugin, in Agent rules");
    expect(words(await page(SLACK_ACCOUNT, { every: "off" })).join(" ")).toContain("Agents can’t use any of these for now");
  });

  it("marks what somebody else changed today, and says in its header when", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-27T15:00:00Z"), toFake: ["Date"] });
    const at = "2026-12-27T14:40:00Z";
    const account = { ...having({ post: "allowed" }), changedAt: at, ruleChanges: [{ ability: "post", api: null, label: "Post and reply", from: "ask" as const, to: "allowed" as const, by: { userId: "u-riley", name: "Riley Moore" }, agent: false, policy: false, at }] };
    const html = await page(account);
    expect(words(html).join(" ")).toContain("was Ask first");
    expect(html).toMatch(/aria-label="History\. Changed by Riley Moore at /);
    expect(html).toMatch(/aria-label="Changed by Riley Moore at |>Changed by Riley Moore at /);
    // Nothing is known to have changed: there is no clock, which would say "never".
    expect(await page(SLACK_ACCOUNT)).not.toContain('aria-label="History');
  });

  it("says what agents did with it and where, and how it went only where it didn't simply work", async () => {
    const said = words(await page(HELLO_ACCOUNT, { items: LATELY }));
    expect(said).toEqual(expect.arrayContaining(["Sent a reply to riley@globex.example", "SUP-41", "Read 14 new emails", "Sort the support inbox", "History"]));
    expect(said).not.toContain("Waiting for you");
    const waiting = { ...LATELY[0]!, outcome: "waiting" as const, decidedBy: null, waitingFor: { userId: ALEX, name: "Alex Morgan" } };
    expect(words(await page(HELLO_ACCOUNT, { items: [waiting] }))).toContain("Waiting for you");
    expect(words(await page(HELLO_ACCOUNT, { items: [{ ...waiting, waitingFor: { userId: "u-sam", name: "Sam Taylor" } }] }))).toContain("Waiting for Sam");
    const none = words(await page(HELLO_ACCOUNT));
    expect(none).toContain("No agent has used it yet.");
    expect(none).not.toContain("History");
  });

  it("says why agents can't use it, with the one thing that helps", async () => {
    const out = { ...SLACK_ACCOUNT, status: "needs_reconnect" as const, statusMessage: "Slack signed this account out." };
    const signedOut = await page(out);
    // The catalog doesn't have Slack: nobody can sign in to it now, and the page says why.
    expect(words(signedOut)).toEqual(expect.arrayContaining(["Slack signed this account out.", "Slack isn’t available to connect right now."]));
    expect(words(signedOut)).not.toContain("Sign in again");
    const slack = { ...CATALOG.entries.find((entry) => entry.provider === "notion")!, provider: "slack", name: "Slack" };
    expect(words(await page(out, { catalog: { ...CATALOG, entries: [slack] } }))).toContain("Sign in again");
    // Its rules stay to be read and changed.
    expect(rulesShown(signedOut)).toMatchObject({ post: "Ask first" });
    const member = words(await page({ ...out, canManage: false }, { who: "member" }));
    expect(member).toContain("Ask whoever connected it, or an owner or admin, to sign in again.");
    expect(member).not.toContain("Sign in again");
  });

  it("tests a mailbox's password instead of sending its person to a page that doesn't exist", async () => {
    const mailbox = { ...HELLO_ACCOUNT, via: "direct" as const, status: "needs_reconnect" as const, statusMessage: "The mail server refused the password." };
    const said = words(await page(mailbox));
    expect(said).toEqual(expect.arrayContaining(["The mail server refused the password.", "Test again"]));
    expect(said).not.toContain("Sign in again");
  });

  it("says when the workspace paused it, and offers what this person can do about that", async () => {
    const paused = { ...SLACK_ACCOUNT, status: "paused" as const, statusMessage: "Your workspace doesn’t allow Slack right now, so agents can’t use this account." };
    const owner = words(await page(paused));
    expect(owner).toEqual(expect.arrayContaining(["Paused: your workspace doesn’t allow Slack right now, so agents can’t use it. Its rules stay as they are.", "Allow it again"]));
    const member = words(await page({ ...paused, canManage: false }, { who: "member" }));
    expect(member).toContain("Ask for it");
    expect(member).not.toContain("Allow it again");
  });

  it("belongs to one person alone where it is their own", async () => {
    const own = { ...SLACK_ACCOUNT, owner: { kind: "person" as const, userId: ALEX, name: "Alex Morgan" }, usedBy: null, cantSee: null, createdBy: { userId: ALEX, name: "Alex Morgan" } };
    const said = words(await page(own));
    expect(said).toEqual(expect.arrayContaining(["Only you", "Connected by you"]));
    // Nobody else can use it, so there is no list of who can.
    expect(said).not.toContain("Who can use it");
  });
});
