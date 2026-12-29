import { createElement, Fragment, cloneElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { session as sessionOf } from "@/features/sessions/__tests__/session-fixture";
import type { AgentSession } from "@/features/sessions/api";
import type { Chat } from "@/lib/api/types";
import { ALEX, ACME, appAt, chatId, memoryStorage } from "../beside/__tests__/app-at";
import { resetRecentChats } from "../recent-chats";

/** The chat's header and the menu under its title, as they are drawn: what each says of the agent's session. */

const current = vi.hoisted(() => ({ session: null as AgentSession | null }));
vi.mock("@/features/sessions/session-marker", async (original) => ({
  ...(await original<typeof import("@/features/sessions/session-marker")>()),
  useSession: () => current.session,
}));
// Drawn in place: a menu and a tooltip are drawn elsewhere on the page, and only while they are open.
type Part = { children?: ReactNode };
vi.mock("@otterflo/ui/components/dropdown-menu", async (original) => ({
  ...(await original<typeof import("@otterflo/ui/components/dropdown-menu")>()),
  DropdownMenuContent: ({ children }: Part) => createElement("div", { role: "menu" }, children),
  DropdownMenuItem: ({ children }: Part) => createElement("div", { role: "menuitem" }, children),
}));
vi.mock("@otterflo/ui/components/tooltip", () => ({
  Tooltip: ({ children }: Part) => createElement(Fragment, null, children),
  TooltipTrigger: ({ render, children }: Part & { render?: ReactElement }) => (render ? cloneElement(render, undefined, children) : createElement("span", null, children)),
  TooltipContent: ({ children }: Part) => createElement("div", { role: "tooltip" }, children),
}));

const { ChatHeader } = await import("../chat-header");

const CHAT = chatId(1);
const chat: Chat = { id: CHAT, workspaceId: ACME, title: "Weekly report", createdBy: ALEX, access: "owner", createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z" };

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  resetRecentChats();
  current.session = null;
});

const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** The header's own marks by their names, the menu's row for Start fresh, and that row's tooltip. */
async function says(state: AgentSession["state"] | null, working = false) {
  current.session = state && sessionOf({ state, chatId: CHAT });
  const app = await appAt(`/w/acme/tasks?chat=${CHAT}`);
  const markup = app.drawn(
    createElement(ChatHeader, {
      ...{ chatId: CHAT, chat, title: "Weekly report", rename: null, owns: true, members: null, sharedBy: null, onPeople: () => undefined },
      ...{ agent: null, working, runActivity: "", alone: false },
    }),
  );
  const [, menu = ""] = markup.match(/<div role="menu">(.*?)<\/h2>/) ?? [];
  const row = menu.slice(menu.indexOf("Start fresh"));
  return {
    header: [...markup.replace(menu, "").matchAll(/role="status"[^>]*aria-label="([^"]*)"/g)].map(([, label]) => label),
    menu: menu.includes("Start fresh") ? words(row.slice(0, row.search(/<div role="(?:tooltip|menuitem|separator)"/))).replace(/^Start fresh Keeps the chat, clears the agent’s desk ?/, "") : null,
    tooltip: words(row.match(/<div role="tooltip">(.*?)<\/div>/)?.[1] ?? ""),
  };
}

describe("the agent's session, in the header and the menu under the title", () => {
  it("shows nothing in the header while the chat rests: the menu says so, since when, and what wakes it", async () => {
    const { header, menu, tooltip } = await says("paused");
    expect(header).toEqual([]);
    expect(menu).toBe("Session: Paused . Your next message picks up right here");
    expect(tooltip).toMatch(/^Paused since .+ Your next message picks up right here$/);
  });

  it("is in the header while it wakes, after a message: nothing happens yet, and that is why", async () => {
    for (const working of [false, true]) {
      const { header, menu, tooltip } = await says("resuming", working);
      expect(header).toEqual(["Resuming: Picking up where it left off."]);
      expect([menu, tooltip]).toEqual(["Session: Resuming", ""]);
    }
  });

  it("shows nothing in the header when it is ready, or when there is none", async () => {
    expect(await says("ready")).toEqual({ header: [], menu: "Session: Ready", tooltip: "" });
    expect(await says("ready", true)).toEqual({ header: [], menu: "", tooltip: "" });
    expect(await says(null)).toEqual({ header: [], menu: null, tooltip: "" });
  });
});
