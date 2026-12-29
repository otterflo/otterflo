import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uiSettingsKeys, uiSettingsQuery } from "@/features/side-panel/ui-settings";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { ApiError } from "@/lib/http/errors";
import { memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { useMenuApps, type MenuApps } from "../menu";

/** What an API that keeps the menu sends, and one from before it did. */
const answer = (hidden: string[]) => ({ ...older, menu: { hidden } });
const older = { sidePanel: { order: [], collapsed: [] }, layout: { chatSide: "center", filePanelWidth: null }, updatedAt: null };

let client: QueryClient;
beforeEach(() => {
  // A question that failed stays one here, as it does for the frame, which is there all the time.
  client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  vi.stubGlobal("localStorage", memoryStorage());
});
afterEach(() => vi.unstubAllGlobals());

const has = (document: unknown, workspaceId = "ws_1") => client.setQueryData(uiSettingsKeys.settings(workspaceId), document);
/** What this device saw the last time the app was open. */
const keeps = (hidden: string[], workspaceId = "ws_1") => localStorage.setItem(`otterflo.menu.${workspaceId}`, JSON.stringify(hidden));

function menuApps(workspaceId = "ws_1"): MenuApps {
  let found: MenuApps | null = null;
  const Reader = () => {
    found = useMenuApps();
    return null;
  };
  const active = { me: {} as Me, workspace: { id: workspaceId } as WorkspaceSummary };
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: active }, createElement(Reader))));
  return found!;
}

describe("which apps are out of the person's menu", () => {
  it("is what the API says, in the menu's own order", () => {
    has(answer(["code", "tasks"]));
    expect(menuApps()).toEqual({ hidden: ["tasks", "code"], setInMenu: expect.any(Function) });
    has(answer([]));
    expect(menuApps()).toEqual({ hidden: [], setInMenu: expect.any(Function) });
  });

  it("leaves out a section that always shows, and one this app doesn't have", () => {
    has(answer(["files", "apps", "sheets", "design"]));
    expect(menuApps().hidden).toEqual(["design"]);
  });

  it("is each workspace's own", () => {
    has(answer(["code"]));
    has(answer([]), "ws_2");
    expect(menuApps("ws_1").hidden).toEqual(["code"]);
    expect(menuApps("ws_2").hidden).toEqual([]);
  });

  it("is what this device saw last until the API answers, with nothing to switch", () => {
    expect(menuApps()).toEqual({ hidden: [], setInMenu: null });
    keeps(["code"]);
    expect(menuApps()).toEqual({ hidden: ["code"], setInMenu: null });
    expect(menuApps("ws_2").hidden).toEqual([]);
    // The side panel was changed before the first answer came: the document has only that.
    has({ sidePanel: older.sidePanel });
    expect(menuApps()).toEqual({ hidden: ["code"], setInMenu: null });
  });

  it("stays what this device saw while the API can't be reached", async () => {
    keeps(["code"]);
    await fails(new ApiError("api", 0, "network", "offline"));
    expect(menuApps()).toEqual({ hidden: ["code"], setInMenu: null });
  });

  it("is nothing on a server that doesn't keep it, where no switch could bring one back", async () => {
    keeps(["code"]);
    has(older);
    expect(menuApps()).toEqual({ hidden: [], setInMenu: null });
    client.clear();
    await fails(new ApiError("api", 404, "not_found", "Not found"));
    expect(menuApps()).toEqual({ hidden: [], setInMenu: null });
  });
});

const fails = (error: ApiError) => client.fetchQuery({ ...uiSettingsQuery("ws_1"), queryFn: () => Promise.reject(error) }).catch(() => undefined);
