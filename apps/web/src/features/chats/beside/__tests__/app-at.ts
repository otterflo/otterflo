import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterContextProvider } from "@tanstack/react-router";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { queryKeys } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { setStoragePerson } from "@/lib/person-storage";
import { createQueryClient } from "@/lib/query-client";
import { createAppRouter } from "@/router";
import { NEW_CHAT } from "../place";
import { chatIsHere, resetRemembered } from "../remember";
import { placeShown } from "../route";

/*
 * The app's own router at an address, for tests of the chat beside the page: every route, redirect
 * and link rule as people get them, without drawing a page.
 */

export const ALEX = "u-alex";
export const ACME = "11111111-1111-4111-8111-111111111111";
export const GLOBEX = "22222222-2222-4222-8222-222222222222";

/** A chat's id from a small number, so a test reads. */
export const chatId = (n: number): string => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const me: Me = {
  user: { id: ALEX, name: "Alex Morgan", email: "alex@acme.example", image: null } as Me["user"],
  workspaces: [
    { id: ACME, name: "Acme", slug: "acme", role: "owner" },
    { id: GLOBEX, name: "Blue Fern", slug: "blue-fern", role: "member" },
  ],
  activeWorkspaceId: ACME,
};

/** Alex in one of the two workspaces, as the app's frame hands it to what it draws. */
export const personAt = (workspaceId?: string | null): ActiveWorkspace => ({ me, workspace: me.workspaces.find((each) => each.id === workspaceId) ?? me.workspaces[0]! });

/** A `localStorage` in memory, as the store tests have. */
export function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  };
}

/** `opens`: which chats load once they are on screen, as their panel would say (../use-chat-found.ts). Every one, unless told otherwise. */
export async function appAt(url: string, { opens = () => true }: { opens?: (chatId: string, workspaceId: string | null) => boolean } = {}) {
  // A page that loads knows only what is stored.
  resetRemembered();
  setStoragePerson(ALEX);
  const queryClient = createQueryClient();
  queryClient.setQueryData(queryKeys.me, me);
  const history = createMemoryHistory({ initialEntries: [url] });
  const router = createAppRouter(queryClient, { history, isServer: false, origin: "http://app.otterflo.localhost", scrollRestoration: false });
  router.subscribe("onResolved", () => {
    const { chat = null, workspace = null } = placeShown() ?? {};
    if (chat && chat !== NEW_CHAT && opens(chat, workspace)) chatIsHere(chat);
  });
  // As the app's provider does: a change of the address loads it.
  router.history.subscribe(() => void router.load());
  await router.load();
  /** The address in the bar, past the workspace. */
  const inWorkspace = (href: string) => href.replace(/^\/w\/acme(?=[/?#]|$)/, "").replace(/^(?!\/)/, "/");
  const address = () => inWorkspace(router.state.location.href);
  const settle = async (move: () => unknown) => {
    void move();
    await router.load();
    return address();
  };
  return {
    router,
    queryClient,
    address,
    place: placeShown,
    /** Follows a link: what `<Link>` and `navigate` do with a target. */
    go: (target: object) => settle(() => router.navigate(target as never)),
    /** Whatever else a person does that moves the app, such as closing the chat. */
    does: settle,
    back: () => settle(() => router.history.back()),
    forward: () => settle(() => router.history.forward()),
    /** The address a link has, without following it. */
    link: (target: object) => inWorkspace(router.buildLocation(target as never).href),
    /** The markup of something drawn on that page, and what a hook answers there. One render on the server: effects don't run. */
    drawn,
    says: <T,>(useHook: () => T): T => {
      const answers: T[] = [];
      const Probe = () => {
        answers.push(useHook());
        return null;
      };
      drawn(createElement(Probe));
      return answers.at(-1)!;
    },
  };

  function drawn(element: ReactElement): string {
    const inside = createElement(ActiveWorkspaceContext, { value: personAt(placeShown()?.workspace) }, element);
    return renderToStaticMarkup(createElement(RouterContextProvider, { router } as never, createElement(QueryClientProvider, { client: queryClient }, inside)));
  }
}
