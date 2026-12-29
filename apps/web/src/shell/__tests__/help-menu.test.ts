import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cloneElement, createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cloudLinkQuery } from "@/features/cloud/api";
import { blankPage } from "@/features/chats/beside/__tests__/blank-page";
import { CHAT_KEY, PAGE_KEY, STEPS_KEY } from "@/features/chats/beside/keys";
import type { RowPlace } from "../row-place";

// Open and drawn in place, with every item's click at hand: a menu is drawn elsewhere on the page,
// and only while it is open.
const { clicks, root } = vi.hoisted(() => ({
  clicks: new Map<string, () => void>(),
  root: {} as { open?: boolean; onOpenChange?: (open: boolean) => void },
}));
type Item = { render?: ReactElement<{ role?: string }>; onClick?: () => void; children?: ReactNode };
vi.mock("@otterflo/ui/components/dropdown-menu", async (original) => {
  const real = await original<typeof import("@otterflo/ui/components/dropdown-menu")>();
  return {
    ...real,
    DropdownMenu: ({ open, onOpenChange, children }: Item & typeof root) => {
      Object.assign(root, { open, onOpenChange });
      return createElement(real.DropdownMenu, null, children);
    },
    DropdownMenuContent: ({ children }: Item) => createElement("div", { role: "menu" }, children),
    DropdownMenuItem: ({ render, onClick, children }: Item) => {
      if (onClick) clicks.set([children].flat().find((child) => typeof child === "string") ?? "", onClick);
      return cloneElement(render ?? createElement("div"), { role: "menuitem" }, children);
    },
  };
});
// The form as it is on the page, without what a person writes in it.
vi.mock("@/features/feedback/feedback-dialog", () => ({
  FeedbackDialog: ({ open, kind }: { open: boolean; kind: string }) => (open ? createElement("form", { "data-kind": kind }) : null),
}));
vi.mock("@/features/runs/running-popover", () => ({ AgentsAtWork: () => null }));
// A dialog drawn in place, with its own classes.
vi.mock("@otterflo/ui/components/dialog", async (original) => ({
  ...(await original<typeof import("@otterflo/ui/components/dialog")>()),
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
  DialogContent: ({ className, children }: { className: string; children: ReactNode }) => createElement("dialog", { className }, children),
  DialogTitle: ({ children }: { children: ReactNode }) => createElement("h2", null, children),
}));
// The addresses alone: there is no router around the menu here.
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ to, role, children }: { to: string; role?: string; children: ReactNode }) => createElement("a", { href: to, role }, children),
}));

const { HelpDialogs, HelpMenu } = await import("../help-menu");
const { RowSigns } = await import("../workspace-row");
const { at } = await import("@/lib/links");

describe("the help menu", () => {
  it("starts with the workspace's Guide, a link, then the shortcuts and the links out", () => {
    const markup = renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(HelpMenu, { place: "row" })));
    const items = [...markup.matchAll(/<(a|div)([^>]*role="menuitem"[^>]*)>(.*?)<\/\1>/g)].map(([, , attributes, inside]) => ({
      text: inside!.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim(),
      href: attributes!.match(/href="([^"]*)"/)?.[1],
    }));
    expect(items[0]).toEqual({ text: "Guide", href: at.guide().to });
    expect(items.map((item) => item.text)).toEqual(["Guide", "Keyboard shortcuts ⌘/", "Docs", "What's new", "Get the Mac app Apple silicon", "Send feedback", "Report a bug", "GitHub Open source"]);
    // Everything but the Guide and the shortcuts leaves the app.
    expect(items.slice(2).every((item) => item.href?.startsWith("https://"))).toBe(true);
  });

  it("keeps the form a person is writing in when the menu moves with the side panel, into the column and back", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    // Otterflo Cloud, where feedback has a form.
    client.setQueryData(cloudLinkQuery().queryKey, { mode: "hosted" } as never);
    const frame = (place: RowPlace) => createElement(QueryClientProvider, { client }, createElement(RowSigns, { place, statuses: [] }), createElement(HelpDialogs));
    const page = blankPage();
    await page.draw(frame("row"));
    await page.after(clicks.get("Report a bug")!);
    const form = page.body.querySelector("form");
    expect(form?.getAttribute("data-kind")).toBe("bug");
    for (const place of ["column", "row"] as const) {
      await page.draw(frame(place));
      expect(page.body.querySelector("form") === form, place).toBe(true);
    }
    page.leave();
  });

  it("closes when ⌘/, which it says itself, opens the shortcuts", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(cloudLinkQuery().queryKey, { mode: "selfhosted" } as never);
    const page = blankPage();
    await page.draw(createElement(QueryClientProvider, { client }, createElement(HelpMenu, { place: "row" }), createElement(HelpDialogs)));
    await page.after(() => root.onOpenChange!(true));
    expect([root.open, page.body.querySelector("dialog")]).toEqual([true, null]);
    page.press("/");
    await page.after(() => new Promise((done) => setTimeout(done)));
    expect([root.open, page.body.querySelector("dialog h2")?.textContent]).toEqual([false, "Keyboard shortcuts"]);
    page.leave();
  });

  it("lists the chat's keys with the others, and keeps the title and the list in a low window", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(cloudLinkQuery().queryKey, { mode: "selfhosted" } as never);
    const page = blankPage();
    await page.draw(createElement(QueryClientProvider, { client }, createElement(HelpMenu, { place: "row" }), createElement(HelpDialogs)));
    await page.after(clicks.get("Keyboard shortcuts")!);

    const keys = page.body.querySelectorAll("dialog kbd").map((kbd) => kbd.textContent);
    for (const key of [CHAT_KEY, PAGE_KEY, STEPS_KEY]) expect(keys, key).toContain(formatShortcut(key));
    expect(new Set(keys).size, "one key, one row").toBe(keys.length);

    // The dialog is never higher than the window, and what scrolls is the list, with the arrow keys too.
    const dialog = page.body.querySelector("dialog")!;
    expect(dialog.getAttribute("class")).toContain("max-h-[calc(100svh-2rem)]");
    const list = dialog.querySelector("[tabindex=0]")!;
    expect(list.getAttribute("class")).toContain("overflow-y-auto");
    expect([list.querySelectorAll("kbd").length, list.querySelectorAll("h2").length]).toEqual([keys.length, 0]);
    page.leave();
  });
});
