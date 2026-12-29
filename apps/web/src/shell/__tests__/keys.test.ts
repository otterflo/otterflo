import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/api/queries";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";

/*
 * The keys that work on every page, with React's real effects. There is no page here: what a key
 * opens is a stand-in that says whether it is open.
 */
const { navigate, open } = vi.hoisted(() => ({ navigate: vi.fn(), open: { palette: false, shortcuts: false } }));
type Around = { children?: ReactNode };
const around = ({ children }: Around) => children;
const nothing = () => null;
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navigate,
  useParams: () => ({ workspace: "acme" }),
  useRouterState: () => "files",
  Outlet: nothing,
}));
vi.mock("@otterflo/ui/components/dropdown-menu", async (original) => ({
  ...(await original<typeof import("@otterflo/ui/components/dropdown-menu")>()),
  DropdownMenu: nothing,
}));
vi.mock("@otterflo/ui/components/dialog", async (original) => ({
  ...(await original<typeof import("@otterflo/ui/components/dialog")>()),
  Dialog: (dialog: { open: boolean }) => {
    open.shortcuts = dialog.open;
    return null;
  },
}));
vi.mock("@otterflo/ui/components/alert-dialog", async (original) => ({
  ...(await original<typeof import("@otterflo/ui/components/alert-dialog")>()),
  AlertDialog: nothing,
}));
vi.mock("../command-palette", () => ({
  CommandPalette: (palette: { open: boolean }) => {
    open.palette = palette.open;
    return null;
  },
}));
vi.mock("../registry", () => ({ activities: [], menu: { top: [], bottom: [] }, slots: { overlays: [] }, statusItems: [], commandSources: [], paletteSearch: null }));
vi.mock("../app-links", () => ({ AppLinksProvider: around }));
vi.mock("../runtime/workspace-runtime", () => ({ WorkspaceRuntimeProvider: around }));
vi.mock("@/lib/storage/workspace-storage", () => ({ WorkspaceStorageProvider: around, useWorkspaceStorage: () => null }));
vi.mock("@/features/chats/item-cards/item-tip", () => ({ ItemTips: nothing }));
vi.mock("@/features/workspaces/tab-identity", () => ({ useWorkspaceTab: () => undefined }));
vi.mock("@/features/feedback/feedback-dialog", () => ({ FeedbackDialog: nothing }));
vi.mock("@/features/desktop/queries", () => ({
  useBridge: () => ({}),
  useDesktopAccounts: () => ({ data: undefined }),
  useDesktopDrives: () => ({ data: undefined }),
  useDesktopPlatform: () => ({ os: "mac", drives: true }),
}));

const { SidebarProvider } = await import("@otterflo/ui/components/sidebar");
const { AccountMenu } = await import("../account-menu");
const { AppFrame } = await import("../app-frame");
const { HelpDialogs } = await import("../help-menu");
const { DesktopAccountMenu } = await import("@/features/desktop/account-menu");

const ACME: WorkspaceSummary = { id: "ws-1", name: "Acme", slug: "acme", role: "owner" };
const ME: Me = {
  user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null },
  workspaces: [ACME, { ...ACME, id: "ws-2", name: "Acme Studio", slug: "studio" }],
  activeWorkspaceId: ACME.id,
  view: "simple",
};

let listeners: Array<(event: KeyboardEvent) => void>;
let leave: () => void;

beforeEach(() => {
  navigate.mockReset();
  Object.assign(open, { palette: false, shortcuts: false });
  listeners = [];
  const none = () => undefined;
  // As much of a page as React needs to put a few boxes on it.
  const document: Record<string, unknown> = { activeElement: null, addEventListener: none, removeEventListener: none };
  const element = () => ({
    nodeType: 1,
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    ownerDocument: document,
    style: { setProperty: none },
    setAttribute: none,
    appendChild: none,
    removeChild: none,
    addEventListener: none,
    removeEventListener: none,
  });
  document.createElement = element;
  const window = {
    document,
    HTMLIFrameElement: class {},
    location: { origin: "https://app.acme.example" },
    matchMedia: () => ({ matches: false, addEventListener: none, removeEventListener: none }),
    addEventListener: (kind: string, listener: (event: KeyboardEvent) => void) => void (kind === "keydown" && listeners.push(listener)),
    removeEventListener: (_kind: string, listener: (event: KeyboardEvent) => void) => void (listeners = listeners.filter((each) => each !== listener)),
  };
  document.defaultView = window;
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  leave();
  expect(listeners).toHaveLength(0);
  vi.unstubAllGlobals();
});

/** Puts one part of the frame on the page, for Alex in Acme. */
async function show(part: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, queryFn: () => null } } });
  client.setQueryData(queryKeys.me, ME);
  const root = createRoot((document as unknown as { createElement: () => HTMLElement }).createElement());
  leave = () => {
    act(() => root.unmount());
    client.clear();
  };
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: { me: ME, workspace: ACME } }, part))));
}

/** Presses a key on a Mac; answers whether the app took it. `taken`: something nearer had it first. */
function press(key: string, mods: Partial<KeyboardEvent> = { metaKey: true }, taken = false): boolean {
  const code = /\d/.test(key) ? `Digit${key}` : /[a-z]/.test(key) ? `Key${key.toUpperCase()}` : "";
  let took = taken;
  const event = {
    ...{ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods },
    get defaultPrevented() {
      return took;
    },
    preventDefault: () => void (took = true),
  };
  act(() => {
    for (const listener of [...listeners]) listener(event as unknown as KeyboardEvent);
  });
  return !taken && took;
}

describe("on every page", () => {
  it("⌘, opens the settings", async () => {
    await show(createElement(AppFrame, { workspaceId: ACME.id }));
    expect(press(",")).toBe(true);
    expect(navigate.mock.calls).toEqual([[at.settings()]]);
  });

  it("⌘K opens the palette, and closes it again", async () => {
    await show(createElement(AppFrame, { workspaceId: ACME.id }));
    expect([press("k"), open.palette]).toEqual([true, true]);
    expect([press("k"), open.palette]).toEqual([true, false]);
  });

  it("⌘/ opens the keyboard shortcuts, and closes them again", async () => {
    await show(createElement(HelpDialogs));
    expect([press("/"), open.shortcuts]).toEqual([true, true]);
    expect([press("/"), open.shortcuts]).toEqual([true, false]);
  });

  it("⌘B asks the frame to hide the side panel, or to show it", async () => {
    const asked = vi.fn();
    await show(createElement(SidebarProvider, { open: true, onOpenChange: asked }));
    expect(press("b")).toBe(true);
    leave();
    await show(createElement(SidebarProvider, { open: false, onOpenChange: asked }));
    press("b");
    expect(asked.mock.calls).toEqual([[false], [true]]);
  });

  it.each([
    ["the browser", AccountMenu],
    ["the Otterflo app", DesktopAccountMenu],
  ])("⌃1 to ⌃9 in %s open that workspace's Home, without the chat beside this one's page", async (_where, Menu) => {
    await show(createElement(Menu, { place: "row" }));
    expect(press("2", { ctrlKey: true })).toBe(true);
    expect(navigate.mock.calls).toEqual([[{ to: "/w/studio", search: { chat: undefined } }]]);
    // The one that is open, and one there isn't.
    press("1", { ctrlKey: true });
    expect(press("3", { ctrlKey: true })).toBe(false);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("leave a key alone that something nearer took, and keys that are almost theirs", async () => {
    const parts = [createElement(AppFrame, { key: "frame", workspaceId: ACME.id }), createElement(HelpDialogs, { key: "help" }), createElement(AccountMenu, { key: "menu", place: "row" })];
    await show(parts);
    for (const key of [",", "k", "/"]) press(key, { metaKey: true }, true);
    press("2", { ctrlKey: true }, true);
    for (const key of [",", "k", "/", "2"]) expect(press(key, { metaKey: true, altKey: true })).toBe(false);
    expect([navigate.mock.calls, open]).toEqual([[], { palette: false, shortcuts: false }]);
  });
});
