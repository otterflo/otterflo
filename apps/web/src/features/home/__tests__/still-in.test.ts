import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { draftsOf } from "@/features/chats/drafts";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { HomeBox } from "../home-box";
import { useStillIn } from "../still-in";

// Home's box without what is in it: what it does with a chat its message made, and which chats it opened.
const box = vi.hoisted(() => ({ made: (_chatId: string) => {}, opened: [] as string[] }));
vi.mock("@/features/chats/use-chat-composer", () => ({
  useChatComposer: ({ onChatMade }: { onChatMade: (chatId: string) => void }) => {
    box.made = onChatMade;
    return { refusal: null, dismissRefusal: () => undefined, composer: { placeholder: "" } };
  },
}));
vi.mock("@/features/chats/composer", () => ({ Composer: () => null }));
vi.mock("@/features/chats/beside/moves", () => ({ showChat: (chatId: string) => void box.opened.push(chatId) }));
beforeEach(() => void (box.opened = []));

const ACME: ActiveWorkspace = {
  me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-acme" },
  workspace: { id: "ws-acme", name: "Acme", slug: "acme", role: "member" },
};

/** The app at a workspace's address, and what `useStillIn` tells a message box there. The page of `slow` loads until `arrive()`. */
async function boxIn(slug: string, slow?: string, page: ReactNode = null) {
  let arrive = () => {};
  const loading = new Promise<void>((resolve) => (arrive = resolve));
  const root = createRootRoute();
  const workspace = createRoute({ getParentRoute: () => root, path: "/w/$workspace", loader: ({ params }) => (params.workspace === slow ? loading : undefined) });
  const chats = createRoute({ getParentRoute: () => workspace, path: "/chats" });
  const history = createMemoryHistory({ initialEntries: [`/w/${slug}`] });
  const router = createRouter({ routeTree: root.addChildren([workspace.addChildren([chats])]), history, isServer: false, origin: "http://app.otterflo.localhost" });
  // As the app's provider does: a change of the address loads it.
  history.subscribe(() => void router.load());
  await router.load();
  let stillIn = () => false;
  function Box() {
    stillIn = useStillIn(slug);
    return page;
  }
  // The routes of this small app aren't the ones the app registers.
  renderToStaticMarkup(createElement(RouterContextProvider, { router } as never, createElement(Box)));
  return { stillIn: () => stillIn(), go: (href: string) => router.navigate({ href } as never), shown: () => router.state.resolvedLocation?.pathname, arrive };
}

describe("a message whose chat is made late", () => {
  it("may open its chat from any page of the workspace it was sent in", async () => {
    const box = await boxIn("acme");
    expect(box.stillIn()).toBe(true);
    await box.go("/w/acme/chats");
    expect(box.stillIn()).toBe(true);
  });

  it("doesn't open its chat in another workspace, not even in one whose name begins like it", async () => {
    const box = await boxIn("acme");
    await box.go("/w/birch");
    expect(box.stillIn()).toBe(false);
    await box.go("/w/acme-two");
    expect(box.stillIn()).toBe(false);
  });

  it("knows the person went while the other workspace still loads", async () => {
    const box = await boxIn("acme", "birch");
    const going = box.go("/w/birch");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(box.shown()).toBe("/w/acme");
    expect(box.stillIn()).toBe(false);
    box.arrive();
    await going;
    expect(box.stillIn()).toBe(false);
  });
});

describe("Home's box", () => {
  const home = () => boxIn("acme", undefined, createElement(ActiveWorkspaceContext, { value: ACME }, createElement(HomeBox)));

  it("opens the chat its message made", async () => {
    await home();
    box.made("chat-1");
    expect(box.opened).toEqual(["chat-1"]);
    // Where the person goes on writing: that chat's own box takes the focus.
    expect(draftsOf("ws-acme").get("chat-1").cue).toBe(true);
  });

  it("leaves it in the list when the person went to another workspace meanwhile", async () => {
    const { go } = await home();
    await go("/w/birch");
    box.made("chat-1");
    expect(box.opened).toEqual([]);
  });
});
