import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { notifyManager, QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@otterflo/ui/components/sonner";
import { meSettingsKey, type MeSettings } from "@/features/settings/me-settings";
import { api } from "@/lib/api";
import { meQuery, queryKeys } from "@/lib/api/queries";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { ApiError } from "@/lib/http/errors";
import { useSaveView, useView, viewFor } from "../view";

const ACME: WorkspaceSummary = { id: "ws-1", name: "Acme", slug: "acme", role: "member" };
const ALEX: Me = {
  user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null },
  workspaces: [ACME],
  activeWorkspaceId: ACME.id,
  view: "simple",
};

describe("the view", () => {
  it("is detailed only for someone who turned More detail on", () => {
    expect(viewFor({ view: "detailed" })).toBe("detailed");
    expect(viewFor({ view: "simple" })).toBe("simple");
    // A server from before there was a choice.
    expect(viewFor({})).toBe("simple");
  });

  it("is the person's for every screen under the frame, and simple outside one", () => {
    const Probe = () => useView();
    const shown = (me: Me) => renderToStaticMarkup(createElement(ActiveWorkspaceContext, { value: { me, workspace: ACME } }, createElement(Probe)));
    expect(shown(ALEX)).toBe("simple");
    expect(shown({ ...ALEX, view: "detailed" })).toBe("detailed");
    expect(renderToStaticMarkup(createElement(Probe))).toBe("simple");
  });
});

describe("saving the view", () => {
  const SETTINGS: MeSettings = { suggestToColleagues: false, defaultEffort: "high", view: "simple" };
  let client: QueryClient;
  let hook: ReturnType<typeof useSaveView>;
  let leave: () => void;

  // Screens hear of a change right after it, not a timer later, so `step` has seen all of it.
  beforeAll(() => notifyManager.setScheduler(queueMicrotask));
  beforeEach(() => {
    // Real React on a page that is only what it needs to run effects: nothing is drawn.
    const nothing = () => undefined;
    const document: Record<string, unknown> = { activeElement: null, addEventListener: nothing, removeEventListener: nothing };
    const window = { document, HTMLIFrameElement: class {} };
    document.defaultView = window;
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = { nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document, addEventListener: nothing, removeEventListener: nothing };
    const root = createRoot(container as unknown as HTMLElement);

    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(queryKeys.me, ALEX);
    client.setQueryData(meSettingsKey, SETTINGS);
    const Saver = () => {
      hook = useSaveView();
      return null;
    };
    act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Saver))));
    leave = () => act(() => root.unmount());
  });
  afterEach(() => {
    leave();
    client.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const me = () => client.getQueryData<Me>(queryKeys.me);

  /** Does it, and lets everything that follows from it happen. */
  const step = (does: () => void) =>
    act(async () => {
      does();
      await new Promise((resolve) => setTimeout(resolve));
    });

  /** The server, answered by hand: what each save sent, and how to answer it. */
  function server() {
    const saves: Array<{ sent: unknown; answer: (saved: Partial<MeSettings>) => void; refuse: (error: Error) => void }> = [];
    vi.spyOn(api, "request").mockImplementation((method: string, path: string, body?: unknown) => {
      expect([method, path]).toEqual(["PATCH", "/v1/me/settings"]);
      return new Promise((resolve, reject) => void saves.push({ sent: body, answer: (saved) => resolve({ ...SETTINGS, ...saved } as never), refuse: reject }));
    });
    return saves;
  }

  it("shows the choice when the server has it, not before, and touches nothing else", async () => {
    const saves = server();
    await step(() => void hook.save("detailed"));
    expect(saves.map((save) => save.sent)).toEqual([{ view: "detailed" }]);
    expect(hook.saving).toBe(true);
    expect(me()).toEqual(ALEX);

    // Another setting may be on its way from the same page: only the view is this answer's to write.
    await step(() => saves[0]!.answer({ view: "detailed", suggestToColleagues: true }));
    expect(hook.saving).toBe(false);
    expect(me()).toEqual({ ...ALEX, view: "detailed" });
    expect(client.getQueryData(meSettingsKey)).toEqual({ ...SETTINGS, view: "detailed" });
  });

  it("isn't put back by an answer about the person that was already on its way", async () => {
    const saves = server();
    const answers: Array<(me: Me) => void> = [];
    vi.spyOn(api, "me").mockImplementation(() => new Promise((resolve) => void answers.push(resolve)));
    // In use, as the app frame keeps it, and being read again because the name changed.
    const stop = new QueryObserver(client, { ...meQuery(), staleTime: Infinity }).subscribe(() => undefined);
    await step(() => void client.invalidateQueries({ queryKey: queryKeys.me, exact: true }));
    expect(answers).toHaveLength(1);

    await step(() => void hook.save("detailed"));
    await step(() => saves[0]!.answer({ view: "detailed" }));
    expect(me()?.view).toBe("detailed");
    await step(() => answers[0]!({ ...ALEX, user: { ...ALEX.user, name: "Alex M. Morgan" } }));
    expect(me()?.view).toBe("detailed");

    // The name still comes: it was asked for again, after the save.
    expect(answers).toHaveLength(2);
    await step(() => answers[1]!({ ...ALEX, view: "detailed", user: { ...ALEX.user, name: "Alex M. Morgan" } }));
    expect(me()).toMatchObject({ view: "detailed", user: { name: "Alex M. Morgan" } });
    stop();
  });

  it("asks nothing more when nothing was on its way", async () => {
    const saves = server();
    const asked = vi.spyOn(api, "me").mockResolvedValue(ALEX);
    const stop = new QueryObserver(client, { ...meQuery(), staleTime: Infinity }).subscribe(() => undefined);
    await step(() => void hook.save("detailed"));
    await step(() => saves[0]!.answer({ view: "detailed" }));
    expect(me()).toEqual({ ...ALEX, view: "detailed" });
    expect(asked).not.toHaveBeenCalled();
    stop();
  });

  it("says when it couldn't, leaves the page as it was, and is nobody's to catch", async () => {
    const saves = server();
    const said = vi.spyOn(toast, "error").mockReturnValue("");
    let done: Promise<void> | undefined;
    await step(() => void (done = hook.save("detailed")));
    await step(() => saves[0]!.refuse(new ApiError("api", 503, "internal", "Otterflo is restarting.")));
    await expect(done).resolves.toBeUndefined();
    expect(said).toHaveBeenCalledExactlyOnceWith("Couldn't save the setting", { description: "Otterflo is restarting." });
    expect(hook.saving).toBe(false);
    expect(me()).toEqual(ALEX);
    expect(client.getQueryData(meSettingsKey)).toEqual(SETTINGS);
  });

  it("saves one choice at a time, so the last one stays", async () => {
    const saves = server();
    await step(() => {
      void hook.save("detailed");
      void hook.save("simple");
    });
    expect(saves.map((save) => save.sent)).toEqual([{ view: "detailed" }]);
    await step(() => saves[0]!.answer({ view: "detailed" }));
    expect(saves.map((save) => save.sent)).toEqual([{ view: "detailed" }, { view: "simple" }]);
    await step(() => saves[1]!.answer({ view: "simple" }));
    expect(me()).toEqual(ALEX);
    expect(hook.saving).toBe(false);
  });
});
