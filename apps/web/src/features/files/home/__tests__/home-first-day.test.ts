import { createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { fixtureState } from "@/features/onboarding/fixtures";
import type { OnboardingState } from "@/features/onboarding/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import type { WorkspaceRole } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import type { HomeWithRepos } from "../home-query";

/*
 * Home as it opens for somebody new, with the answers of a server in place: whom it welcomes, what
 * stands under the box then, and that it is the usual Home from then on. Who counts as new is in
 * features/onboarding/__tests__/first-day-rules.test.ts.
 */

const app = vi.hoisted(() => ({ tree: null as unknown, again: 0 }));
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => app.tree,
  useWorkspaceStorage: () => null,
  useTreeSyncStatus: () => ({ status: "synced", pending: 0 }),
}));
vi.mock("@/features/home/home-box", () => ({ HOME_DRAFT: "home", HomeBox: () => createElement("div", { "data-box": "" }) }));
vi.mock("@/features/onboarding/first-things", () => ({ FirstThings: ({ day }: { day: string }) => createElement("div", { "data-things": day }) }));
vi.mock("@/features/onboarding/setup-list", () => ({ SetupList: ({ canHide }: { canHide: boolean }) => createElement("div", { "data-setup": canHide ? "can be hidden" : "stays" }) }));
vi.mock("@/shell/window-chrome", async (original) => ({ ...(await original<typeof import("@/shell/window-chrome")>()), WindowDragRow: () => null }));
vi.mock("../use-asked", () => ({ useAsked: () => 0, useOpenedAgain: () => app.again }));
vi.mock("../use-home-links", () => ({ useHomeLinks: () => () => ({ href: "#", onClick: () => undefined }) }));
vi.mock("../use-home-seen", () => ({ useHomeSeen: () => () => undefined }));
vi.mock("../jump-back-in", () => ({ JumpBackIn: () => createElement("div", { "data-lists": "" }) }));
vi.mock("../changed-section", () => ({ ChangedSection: () => null }));

const { FilesHome } = await import("../home-page");

const NOW = Date.now();
const ago = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();
const by = (userId: string) => ({ userId, name: userId, agent: null });
const file = (path: string, days: number, who = "u-blake") => {
  const parts = path.split("/");
  return node({ id: path, name: parts.at(-1)!, path, parentId: parts.length === 3 ? "r-general" : parts.slice(0, -1).join("/"), rootId: "r-general", createdAt: ago(days), updatedAt: ago(days), updatedBy: by(who) });
};
const GENERAL = node({ id: "r-general", kind: "folder", name: "General", path: "/General" });
/** What setup wrote. */
const COMPANY = [GENERAL, node({ id: "/General/Company", kind: "folder", name: "Company", path: "/General/Company", parentId: "r-general", rootId: "r-general" }), file("/General/Company/company.md", 1)];
const HOME: HomeWithRepos = { since: null, suggestions: [], changes: [], runs: [], comments: [], repoChanges: [], more: false };
const chat = (id: string, createdBy: string) => ({ id, createdBy, title: id });
const SETUPS_OWN = [chat("chat-knowledge", "u-blake")];
const SETUP: OnboardingState = fixtureState({ workspaceId: "ws", step: "finished", createdAt: ago(2), finishedAt: ago(1.5) });

interface Answers {
  onboarding: OnboardingState | number;
  chats: unknown[] | number;
  archived?: unknown[];
  home: HomeWithRepos | number;
  teams: unknown[] | number;
}
let answers: Answers;
let asked: string[];
let kept: Map<string, string>;
let page: BlankPage;
let client: QueryClient;

beforeEach(() => {
  page = blankPage();
  app.tree = loadTree(emptyTree, fullTree(COMPANY));
  app.again = 0;
  answers = { onboarding: SETUP, chats: SETUPS_OWN, home: HOME, teams: [] };
  asked = [];
  kept = new Map();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) });
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const { pathname, searchParams } = new URL(String(input));
    const what = pathname.split("/").at(-1)!;
    asked.push(what);
    const answer = what === "chats" && searchParams.has("archived") ? (answers.archived ?? []) : ({ ...answers, "files-home": answers.home, members: [] } as Record<string, unknown>)[what];
    return typeof answer === "number" ? Response.json({ error: { code: answer === 404 ? "not_found" : "internal", message: "No" } }, { status: answer }) : Response.json(answer);
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => page.leave());

const open = async (role: WorkspaceRole = "owner") => {
  const me = { user: { id: "u-blake", name: "Blake Parker", email: "blake@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws" };
  await page.draw(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: { me, workspace: { id: "ws", name: "Acme", slug: "acme", role } } }, createElement(FilesHome))));
  // Until every answer is there: the queries ask in turns.
  for (let turn = 0; turn < 6; turn += 1) await page.after(() => new Promise((done) => setTimeout(done, 5)));
};
/** What is on the page: whom it greets, the cards, the lists, what is left to set up. */
const seen = () => ({
  greets: page.body.querySelector("h1")?.textContent ?? null,
  things: page.body.querySelector("[data-things]")?.getAttribute("data-things") ?? null,
  lists: page.body.querySelector("[data-lists]") !== null,
  setup: page.body.querySelector("[data-setup]")?.getAttribute("data-setup") ?? null,
});
const USUAL = { greets: expect.stringMatching(/^Good (morning|afternoon|evening), Blake$/), things: null, lists: true };
const NEW_COMPANY = { greets: "Welcome to Acme, Blake", things: "company", lists: false, setup: "stays" };

describe("a new company's Home", () => {
  it("welcomes who set it up, with first things to ask for and what is left to do", async () => {
    await open();
    expect(seen()).toEqual(NEW_COMPANY);
  });

  it("is theirs until they start a chat, setup's own don't count", async () => {
    answers.chats = [...SETUPS_OWN, chat("theirs", "u-casey")];
    await open();
    expect(seen()).toEqual(NEW_COMPANY);
    // It stays as it opened, and is the usual one when they come back.
    answers.chats = [...SETUPS_OWN, chat("mine", "u-blake")];
    await page.after(() => client.invalidateQueries());
    expect(seen()).toEqual(NEW_COMPANY);
    app.again = 1;
    await open();
    expect(seen()).toEqual({ ...USUAL, setup: "can be hidden" });
  });

  it("counts a chat they archived", async () => {
    answers.archived = [chat("mine", "u-blake")];
    await open();
    expect(seen()).toEqual({ ...USUAL, setup: "can be hidden" });
  });

  it("is over for good after their first file, also when that is deleted again", async () => {
    app.tree = loadTree(emptyTree, fullTree([...COMPANY, file("/General/prices.csv", 0.1)]));
    await open();
    expect(seen()).toEqual({ ...USUAL, setup: "can be hidden" });
    app.tree = loadTree(emptyTree, fullTree(COMPANY));
    app.again = 1;
    await open();
    expect(seen()).toEqual({ ...USUAL, setup: "can be hidden" });
  });

  it("is the usual one 14 days after setup, and the setup isn't asked about again", async () => {
    answers.onboarding = { ...SETUP, createdAt: ago(15), finishedAt: ago(14.1) };
    await open();
    expect(seen()).toEqual({ ...USUAL, setup: null });
    asked.length = 0;
    client.clear();
    app.again = 1;
    await open();
    expect(seen()).toEqual({ ...USUAL, setup: null });
    expect(asked).not.toContain("onboarding");
    expect(asked).not.toContain("chats");
  });

  it("shows neither one while it doesn't know, and moves nothing down after", async () => {
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    await open();
    expect(seen()).toEqual({ greets: null, things: null, lists: false, setup: null });
    expect(page.body.querySelector("[data-box]")).not.toBeNull();
  });
});

describe("everybody else's Home", () => {
  it("is the usual one for the owner of an older workspace who never chats", async () => {
    answers.onboarding = 404;
    answers.chats = [];
    await open();
    expect(seen()).toEqual({ ...USUAL, setup: null });
    // Nothing about them is asked for that no answer could change.
    expect(asked).not.toContain("chats");
  });

  it("asks a member nothing about setup, and welcomes one who has just joined", async () => {
    answers.chats = [];
    await open("member");
    expect(seen()).toEqual({ greets: "Welcome to Acme, Blake", things: "joined", lists: true, setup: null });
    expect(asked).not.toContain("onboarding");
  });

  it("is the usual one for a member who has been here before, without asking for the chats", async () => {
    answers.home = { ...HOME, since: ago(1) };
    answers.chats = [];
    await open("member");
    expect(seen()).toEqual({ ...USUAL, setup: null });
    expect(asked).not.toContain("chats");
  });

  it("welcomes everybody in a workspace with nothing in it", async () => {
    app.tree = loadTree(emptyTree, fullTree([GENERAL]));
    answers = { ...answers, onboarding: 404, chats: [] };
    await open();
    expect(seen()).toEqual({ greets: "Welcome to Acme, Blake", things: "empty", lists: false, setup: "stays" });
    client.clear();
    app.again = 1;
    await open("member");
    expect(seen()).toEqual({ greets: "Welcome to Acme, Blake", things: "empty", lists: false, setup: null });
  });

  it.each([
    ["the setup", { onboarding: 500 }],
    ["the chats", { chats: 500 }],
    ["what changed", { home: 500 }],
  ])("is the usual one while %s can't be read, and decides nothing by that", async (_, failing) => {
    answers = { ...answers, ...failing };
    await open();
    expect(seen()).toMatchObject(USUAL);
    expect([...kept].filter(([key, value]) => key.startsWith("otterflo.onboarding.") && value === "true")).toEqual([]);
    // Once it can be read, it is their first day after all.
    answers = { ...answers, onboarding: SETUP, chats: SETUPS_OWN, home: HOME };
    client.clear();
    app.again = 1;
    await open();
    expect(seen()).toEqual(NEW_COMPANY);
  });
});
