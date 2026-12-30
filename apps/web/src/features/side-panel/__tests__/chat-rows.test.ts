import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatAbout, ChatWork } from "@/features/chats/chat-work";
import type { ActiveRunEntry } from "@/features/runs/api";
import type { Chat, Member, Team } from "@/lib/api/types";
import type { ActiveWorkspace } from "@/lib/api/use-workspace";
import { smallDom, type SmallElement } from "@/test/small-dom";

/* The rows of a list of chats, drawn with the app's data: what each says, where it leads and what it can do. */

// The app never renders on a server, so its stores name no server snapshot, which a static render asks for.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useSyncExternalStore: typeof react.useSyncExternalStore = (subscribe, snapshot, server) => react.useSyncExternalStore(subscribe, snapshot, server ?? snapshot);
  return { ...react, useSyncExternalStore };
});

const { teamsQuery } = await import("@/lib/api/queries");
const { ActiveWorkspaceContext } = await import("@/lib/api/use-workspace");
const { membersQuery } = await import("@/features/chats/api");
const { chatWorkQuery } = await import("@/features/chats/chat-work");
const { recentChatsStore } = await import("@/features/chats/recent-chats");
const { runningQuery } = await import("@/features/runs/api");
const { WorkspaceRuntimeProvider } = await import("@/shell/runtime/workspace-runtime");
const { ChatRow, clickChat } = await import("../chat-row");
const { ChatRows } = await import("../chat-rows");

const WS = "ws-rows";
const ACTIVE = {
  me: { user: { id: "u-blake", name: "Blake Parker", email: "blake@acme.example", image: null }, workspaces: [], activeWorkspaceId: WS },
  workspace: { id: WS, name: "Acme", slug: "acme", role: "member" },
} as unknown as ActiveWorkspace;
const TEAMS = [{ id: "t-dev", name: "Development", color: "violet", icon: "code", rootId: "dev", isGeneral: false } as Team];
const MEMBERS: Member[] = [{ userId: "u-riley", name: "Riley Moore", email: "riley@acme.example", image: null, role: "member" }];

const chat = (id: string, more: Partial<Chat> = {}): Chat => ({ id, workspaceId: WS, title: `Chat ${id}`, createdBy: "u-blake", access: "owner", memberCount: 0, createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-26T09:00:00Z", ...more });
const REPO: ChatAbout = { kind: "repo", name: "web", path: "/Development/web", nodeId: null, teamId: "t-dev", mountId: "m1", branch: null };
const work = (chatId: string, more: Partial<ChatWork> = {}): ChatWork => ({ chatId, about: REPO, changes: null, pullRequest: null, ...more });
const run = (chatId: string, more: Partial<ActiveRunEntry> = {}) =>
  ({ id: `r-${chatId}`, kind: "chat", title: "", target: { chatId }, status: "running", waiting: null, currentStep: null, place: { kind: "cloud", name: "" }, startedAt: "2026-12-26T09:00:00Z", costUsd: null, agent: { id: "otterflo", name: "Otterflo" }, startedBy: { userId: "u-blake", name: "Blake Parker" }, canStop: true, helpers: null, ...more }) as ActiveRunEntry;

type Props = ComponentProps<typeof ChatRows>;
async function drawn(props: Omit<Props, "label">, facts: { work?: ChatWork[] | "loading" | "failed"; runs?: ActiveRunEntry[]; address?: string } = {}): Promise<SmallElement[]> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  client.setQueryData(teamsQuery(WS).queryKey, TEAMS as never);
  client.setQueryData(membersQuery(WS).queryKey, MEMBERS);
  client.setQueryData(runningQuery(WS).queryKey, facts.runs ?? []);
  if (facts.work === "failed") await client.fetchQuery({ ...chatWorkQuery(WS), queryFn: () => Promise.reject(new Error("offline")) } as never).catch(() => undefined);
  else if (facts.work !== "loading") client.setQueryData(chatWorkQuery(WS).queryKey, Object.fromEntries((facts.work ?? []).map((each) => [each.chatId, each])));
  const root = createRootRoute();
  const Page = () => createElement(WorkspaceRuntimeProvider, { workspaceId: WS, children: createElement(ChatRows, { label: "Chats", ...props }) });
  const page = createRoute({ getParentRoute: () => root, path: "/w/$workspace", component: Page });
  const router = createRouter({ routeTree: root.addChildren([page]), history: createMemoryHistory({ initialEntries: [facts.address ?? "/w/acme"] }) });
  await router.load();
  const app = createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: ACTIVE }, createElement(RouterProvider, { router })));
  return smallDom(renderToStaticMarkup(app)).querySelectorAll("li");
}

const control = (row: SmallElement) => row.querySelector("[data-slot=row-control]")!;
/** What a row says, in the order it is heard. */
const says = (row: SmallElement) => control(row).textContent;
const line = (row: SmallElement) => row.querySelector("[data-slot=panel-item-line]");

describe("a chat's row", () => {
  it("is one link to the chat, with nothing to press inside it", async () => {
    const [row] = await drawn({ chats: [chat("c1")] });
    expect(control(row!).tag).toBe("a");
    expect(control(row!).getAttribute("href")).toContain("chat");
    expect(control(row!).getAttribute("href")).toContain("c1");
    expect(control(row!).querySelectorAll("button, a, [tabindex]")).toEqual([]);
  });

  it("has a menu named after the chat, beside the link", async () => {
    const [row] = await drawn({ chats: [chat("c1")] });
    const button = row!.querySelector("[aria-haspopup=menu]")!;
    expect(button.getAttribute("aria-label")).toBe("More for Chat c1");
    expect(control(row!).contains(button)).toBe(false);
  });

  it("marks the chat on screen, which the address says", async () => {
    const open = "0b1c2d3e-4f50-4162-8394-a5b6c7d8e9f0";
    const chats = [chat("c1"), chat(open)];
    const marks = async (address: string) => (await drawn({ chats }, { address })).map((row) => control(row).getAttribute("aria-current"));
    expect(await marks(`/w/acme?chat=${open}`)).toEqual([null, "true"]);
    expect(await marks("/w/acme?chat=new")).toEqual([null, null]);
  });

  it("says that there is something new since the chat was last on screen here, until it is again", async () => {
    const open = "1c2d3e4f-5061-4273-84a5-b6c7d8e9f0a1";
    recentChatsStore("u-blake", WS).see(open, "2026-12-25T09:00:00Z");
    const news = async (address?: string) => (await drawn({ chats: [chat("c1"), chat(open)] }, { address })).map((row) => says(row).startsWith("New, "));
    expect(await news()).toEqual([false, true]);
    expect(await news(`/w/acme?chat=${open}`)).toEqual([false, false]);
  });

  it("says that it is pinned, but not in a list that is called Pinned", async () => {
    expect(says((await drawn({ chats: [chat("c1", { pinned: true })] }))[0]!)).toContain("Pinned");
    expect(says((await drawn({ chats: [chat("c1", { pinned: true })], pins: false }))[0]!)).not.toContain("Pinned");
  });

  it("says whose it is when someone shared it", async () => {
    const [mine, theirs] = await drawn({ chats: [chat("c1"), chat("c2", { access: "reply", createdBy: "u-riley" })], people: true });
    expect(mine!.getAttribute("title")).toBeNull();
    expect(theirs!.getAttribute("title")).toBe("Chat c2 · shared by Riley Moore");
  });
});

describe("its second line", () => {
  it("says what the chat is about and what changed, with the team folder's icon at the end", async () => {
    const [row] = await drawn({ chats: [chat("c1")] }, { work: [work("c1", { changes: { added: 38, removed: 12, files: 4 } })] });
    expect(line(row!)!.textContent).toMatch(/^web.*\+38.*\u221212/);
    expect(says(row!)).toContain("38 lines added");
    expect(line(row!)!.querySelectorAll("svg")).toHaveLength(2);
  });

  it("says its team folder's name to a screen reader, and has it ready for the pointer", async () => {
    const [row] = await drawn({ chats: [chat("c1")] }, { work: [work("c1")] });
    const mark = line(row!)!.querySelector("[data-slot=tooltip-trigger]")!;
    expect(mark.textContent).toBe(", Development");
    // Over the link that covers the row, or the pointer never reaches it; without words of the row's own tooltip.
    expect(mark.getAttribute("class")).toMatch(/\brelative z-10\b/);
    expect(mark.getAttribute("title")).toBe("");
  });

  it("isn't there for a chat without work, whose row stays as high", async () => {
    const [row] = await drawn({ chats: [chat("c1")] });
    expect(line(row!)).toBeNull();
    expect(row!.querySelector("[data-slot=context-menu-trigger]")!.getAttribute("class")).toContain("min-h-12");
  });

  it("keeps its room while the facts load, and gives it up when they fail", async () => {
    // A chat that was made in a team folder: its icon too waits for what the chat turns out to be about.
    const chats = [chat("c1"), { ...chat("c2"), focus: { kind: "team", id: "f-dev", name: "Development", path: "/Development", teamId: "t-dev" } } as Chat];
    for (const row of await drawn({ chats }, { work: "loading" })) {
      expect(line(row)?.textContent).toBe("");
      expect(line(row)?.querySelectorAll("svg")).toEqual([]);
    }
    const failed = await drawn({ chats }, { work: "failed" });
    expect(failed.map(line)).toEqual([null, null]);
    expect(says(failed[0]!)).toContain("Chat c1");
  });

  it("says 'Waiting for you' for a card this person can answer, and names whom another run waits for", async () => {
    const card = { status: "waiting_approval" as const, waiting: { kind: "approval" as const, label: "Send it" } };
    const theirs = { status: "waiting_approval" as const, startedBy: { userId: "u-riley", name: "Riley Moore" } };
    const rows = await drawn({ chats: [chat("c1"), chat("c2")] }, { work: [work("c1"), work("c2")], runs: [run("c1", card), run("c2", theirs)] });
    expect(says(rows[0]!)).toContain("Waiting for you");
    expect(says(rows[1]!)).toContain("Waiting for Riley");
    expect(says(rows[1]!)).not.toContain("Waiting for you");
  });

  it("says what someone else wrote last, with their face, only where the list asks for it", async () => {
    const chats = [chat("c1", { memberCount: 1 })];
    const facts = { work: [work("c1", { lastMessage: { authorId: "u-riley", authorName: "Riley Moore", text: "Looks good", at: "2026-12-26T09:00:00Z" } })] };
    const [inChats] = await drawn({ chats, people: true }, facts);
    // The face stands before the words it goes with, so the title starts where every other one does.
    expect(line(inChats!)!.textContent).toBe("RMRiley: Looks good, Development");
    expect(line(inChats!)!.querySelector("[data-slot=avatar]")!.getAttribute("aria-hidden")).toBe("true");
    const [onHome] = await drawn({ chats }, facts);
    expect(line(onHome!)!.textContent).toBe("web, Development");
    expect(onHome!.querySelector("[data-slot=avatar]")).toBeNull();
  });
});

describe("the end of its first line", () => {
  it("is the time, the dots while an agent works, or that its run waits for its turn", async () => {
    // Five minutes after the chats' last message, so it is the same day in every time zone.
    const now = new Date("2026-12-26T09:05:00Z");
    const rows = await drawn({ chats: [chat("c1"), chat("c2"), chat("c3")], now }, { runs: [run("c2"), run("c3", { status: "queued" })] });
    expect(says(rows[0]!)).toMatch(/\d:\d\d [AP]M$/);
    expect(rows.map((row) => Boolean(row.querySelector("[data-slot=halftone-sea]")))).toEqual([false, true, false]);
    expect(says(rows[2]!)).toContain("Queued");
  });
});

describe("a click on it", () => {
  const click = (change: Partial<{ button: number; metaKey: boolean }>, inApp: boolean) => {
    const event = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, preventDefault: vi.fn(), ...change };
    const done: string[] = [];
    clickChat(event as unknown as Parameters<typeof clickChat>[0], () => done.push("here"), inApp ? () => done.push("behind") : undefined);
    return { done, browsers: event.preventDefault.mock.calls.length === 0 };
  };

  it("opens the chat here", () => {
    for (const inApp of [true, false]) expect(click({}, inApp)).toEqual({ done: ["here"], browsers: false });
  });

  it("with ⌘ or the middle button is the browser's, and opens behind in the Otterflo app", () => {
    for (const change of [{ metaKey: true }, { button: 1 }]) {
      expect(click(change, false)).toEqual({ done: [], browsers: true });
      expect(click(change, true)).toEqual({ done: ["behind"], browsers: false });
    }
  });
});

describe("a row drawn by hand", () => {
  const row = (props: Partial<ComponentProps<typeof ChatRow>>) => smallDom(renderToStaticMarkup(createElement(ChatRow, { chat: chat("c1"), onOpen: () => undefined, ...props }))).querySelector("li")!;

  it("is a button without an address, and has no menu without anything to do", () => {
    expect(control(row({})).tag).toBe("button");
    expect(row({}).querySelector("[aria-haspopup=menu]")).toBeNull();
  });

  it("says that something is new, before its title", () => {
    expect(says(row({ unread: true }))).toBe("New, Chat c1");
  });

  it("has the dot for something new beside the time, with one line and with two", () => {
    for (const props of [{}, { line: {} }, { line: { text: "web" } }]) {
      const html = row({ unread: true, time: "9:00 AM", ...props });
      expect(html.querySelector("[data-slot=row-trailing]")!.querySelector("[data-slot=unread]")).not.toBeNull();
    }
  });
});
