import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cloneElement, createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankPage } from "@/features/chats/beside/__tests__/blank-page";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import type { RowPlace } from "../row-place";

// Open and drawn in place, with every item's click at hand: a menu is drawn elsewhere on the page,
// and only while it is open. So are the tooltips, for the test that asks for them.
type OpenChange = (open: boolean, details: { trigger?: unknown }) => void;
const { clicks, navigate, root, tips } = vi.hoisted(() => ({
  clicks: [] as Array<(event: unknown) => void>,
  navigate: vi.fn(),
  root: {} as { open?: boolean; onOpenChange?: (open: boolean) => void },
  tips: { shown: false, open: [] as OpenChange[] },
}));
type Part = { className?: string; children?: ReactNode };
vi.mock("@otterflo/ui/components/dropdown-menu", async (original) => {
  const real = await original<typeof import("@otterflo/ui/components/dropdown-menu")>();
  return {
    ...real,
    DropdownMenu: ({ open, onOpenChange, children }: Part & typeof root) => {
      Object.assign(root, { open, onOpenChange });
      return createElement(real.DropdownMenu, null, children);
    },
    DropdownMenuContent: ({ className, children }: Part) => createElement("div", { role: "menu", className }, children),
    DropdownMenuItem: ({ onClick, children }: Part & { onClick: (event: unknown) => void }) => {
      clicks.push(onClick);
      return createElement("div", { role: "menuitem" }, children);
    },
    DropdownMenuSub: ({ children }: Part) => createElement(Fragment, null, children),
    DropdownMenuSubTrigger: ({ children }: Part) => createElement("div", { role: "menuitem" }, children),
    DropdownMenuSubContent: () => null,
  };
});
vi.mock("@otterflo/ui/components/tooltip", async (original) => ({
  ...(await original<typeof import("@otterflo/ui/components/tooltip")>()),
  Tooltip: ({ onOpenChange, children }: Part & { onOpenChange?: OpenChange }) => {
    if (onOpenChange) tips.open.push(onOpenChange);
    return createElement(Fragment, null, children);
  },
  TooltipTrigger: ({ render, children }: Part & { render: ReactElement }) => cloneElement(render, undefined, children),
  TooltipContent: ({ children }: Part) => (tips.shown ? createElement("div", { role: "tooltip" }, children) : null),
}));
vi.mock("@tanstack/react-router", async (original) => ({ ...(await original<typeof import("@tanstack/react-router")>()), useNavigate: () => navigate }));

const { AccountMenu } = await import("../account-menu");
const { DesktopAccountMenu } = await import("@/features/desktop/account-menu");

const ACME: WorkspaceSummary = { id: "ws-1", name: "Acme", slug: "acme", role: "owner" };
const ME: Me = {
  user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null },
  workspaces: [ACME, { ...ACME, id: "ws-2", name: "Acme Studio", slug: "studio", role: "member" }],
  activeWorkspaceId: ACME.id,
  view: "simple",
};

beforeEach(() => {
  clicks.length = 0;
  Object.assign(tips, { shown: false, open: [] });
  navigate.mockReset();
  // The Otterflo app's bridge, as far as drawing its menu asks for one.
  const otterfloDesktop = new Proxy({}, { get: () => async () => undefined });
  vi.stubGlobal("window", { otterfloDesktop, location: { origin: "https://app.acme.example" } });
});
afterEach(() => vi.unstubAllGlobals());

const menu = (Menu: typeof AccountMenu, me: Me = ME, place: RowPlace = "row", client = new QueryClient()) =>
  createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: { me, workspace: ACME } }, createElement(Menu, { place })));
const opened = (Menu: typeof AccountMenu, me?: Me) => renderToStaticMarkup(menu(Menu, me));

/** The menu's rows by what they say, with a line where it has one. */
const rows = (markup: string) =>
  markup
    .slice(markup.indexOf('role="menu"'))
    .split(/(?=<div[^>]*role="(?:menuitem|menuitemcheckbox|separator)")/)
    .slice(1)
    .map((row) => (/^<div[^>]*role="separator"/.test(row) ? "" : row.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()));

describe("the workspace menu", () => {
  it("starts with More detail and a line, then has everything it had", () => {
    expect(rows(opened(AccountMenu))).toMatchInlineSnapshot(`
      [
        "More detail Agents at work, branches, code",
        "",
        "A Acme Owner",
        "A Acme Studio Member ⌃2",
        "",
        "New workspace",
        "Workspace settings",
        "Invite people",
        "",
        "Account and profile",
        "Settings ⌘, Mode Light Dark System",
        "",
        "Sign out",
      ]
    `);
  });

  it("does in the Otterflo app too, over every account's workspaces", () => {
    expect(rows(opened(DesktopAccountMenu))).toMatchInlineSnapshot(`
      [
        "More detail Agents at work, branches, code",
        "",
        "AM alex@acme.example",
        "A Acme ⌃1",
        "A Acme Studio ⌃2",
        "Add another account…",
        "",
        "Workspace settings",
        "Drives on this computer",
        "Settings ⌘,",
        "",
        "Sign out of alex@acme.example",
      ]
    `);
  });

  it.each([
    ["the browser", AccountMenu],
    ["the Otterflo app", DesktopAccountMenu],
  ])("switches to another workspace's home in %s, and leaves this one's chat behind", (_, Menu) => {
    opened(Menu);
    const click = { nativeEvent: new Event("click") };
    // The first two are the workspaces: the one that is open does nothing.
    clicks[0]!(click);
    expect(navigate).not.toHaveBeenCalled();
    clicks[1]!(click);
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate.mock.calls[0]![0]).toStrictEqual({ to: "/w/studio", search: { chat: undefined } });
  });

  it.each([
    ["the browser", AccountMenu],
    ["the Otterflo app", DesktopAccountMenu],
  ])("switches with ⌃2 in %s, and closes the menu someone read that in", async (_, Menu) => {
    const page = blankPage();
    Object.assign(window, { otterfloDesktop: new Proxy({}, { get: () => async () => undefined }) });
    await page.draw(menu(Menu));
    await page.after(() => root.onOpenChange!(true));
    expect(root.open).toBe(true);
    page.press("2", { ctrlKey: true, code: "Digit2" });
    await page.after(() => new Promise((done) => setTimeout(done)));
    expect(root.open).toBe(false);
    expect(navigate.mock.calls).toEqual([[{ to: "/w/studio", search: { chat: undefined } }]]);
    page.leave();
  });

  it("opens from one button, in the row and in the column, so an open menu stays at it when the side panel hides or shows", async () => {
    const page = blankPage();
    const client = new QueryClient();
    await page.draw(menu(AccountMenu, ME, "row", client));
    const button = page.body.querySelector("button[aria-haspopup=menu]");
    expect(button?.textContent).toBe("AAcme");
    await page.draw(menu(AccountMenu, ME, "column", client));
    expect(page.body.querySelector("button[aria-haspopup=menu]") === button).toBe(true);
    // Its square alone.
    expect(button?.textContent).toBe("A");
    page.leave();
  });

  it.each([
    ["the browser", AccountMenu, ["Acme", "Acme Studio", "Alex Morgan", "alex@acme.example"]],
    ["the Otterflo app", DesktopAccountMenu, ["alex@acme.example", "Acme", "Acme Studio"]],
  ])("cuts every name in %s at its end, which is on the left for an Arabic one", (_, Menu, names) => {
    const markup = opened(Menu);
    const cut = [...markup.slice(markup.indexOf('role="menu"')).matchAll(/<span data-cut="" dir="auto"[^>]*>([^<]*)</g)];
    expect(cut.map(([, name]) => name)).toEqual(names);
  });

  it("says a workspace's address in its tooltip, under the whole name while the row cuts that", async () => {
    const page = blankPage();
    tips.shown = true;
    await page.draw(menu(AccountMenu));
    const words = () => page.body.querySelectorAll("[role=menu] [role=tooltip]").map((tip) => tip.textContent);
    expect(words()).toEqual(["app.otterflo.localhost/w/acme", "app.otterflo.localhost/w/studio"]);
    const studio = page.body.querySelectorAll("[role=menu] [role=menuitem]")[1]!;
    const show = () => page.after(() => tips.open.at(-1)!(true, { trigger: studio }));
    await show();
    expect(words()[1]).toBe("app.otterflo.localhost/w/studio");
    Object.assign(studio.querySelector("[data-cut]")!, { clientWidth: 60, scrollWidth: 80 });
    await show();
    expect(words()).toEqual(["app.otterflo.localhost/w/acme", "Acme Studioapp.otterflo.localhost/w/studio"]);
    page.leave();
  });

  it("is as high as a few workspaces need, and lets a long list of them scroll by itself", () => {
    const list = (Menu: typeof AccountMenu, count: number) => {
      const workspaces = Array.from({ length: count }, (_, index) => ({ ...ACME, id: `ws-${index + 1}`, slug: `acme-${index}` }));
      return /<div class="([^"]*overflow-y-auto[^"]*)"><div[^>]*role="group"/.exec(opened(Menu, { ...ME, workspaces }))?.[1];
    };
    for (const Menu of [AccountMenu, DesktopAccountMenu]) {
      expect([list(Menu, 1), list(Menu, 2)]).toEqual(["overflow-y-auto", "overflow-y-auto"]);
      expect([list(Menu, 3), list(Menu, 40)]).toEqual(Array(2).fill("overflow-y-auto min-h-[105px] shrink!"));
    }
  });

  it("shows whether the person has More detail on", () => {
    const more = (me: Me) => opened(AccountMenu, me).match(/<div[^>]*role="menuitemcheckbox"[^>]*>/)![0];
    expect(more(ME)).toContain('aria-checked="false"');
    expect(more({ ...ME, view: "detailed" })).toContain('aria-checked="true"');
  });
});
