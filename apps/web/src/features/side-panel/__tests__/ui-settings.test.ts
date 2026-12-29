import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { request, said } = vi.hoisted(() => ({ request: vi.fn<(method: string, path: string, body?: { sidePanel?: object; menu?: { hidden: string[] } }) => Promise<unknown>>(), said: vi.fn() }));
vi.mock("@/lib/api", () => ({ api: { request } }));
vi.mock("@otterflo/ui/components/sonner", () => ({ toast: { error: said } }));

const { changeMenu, changeSidePanel, clampFilePanelWidth, hiddenFrom, layoutFrom, layoutPatch, SAVE_DELAY_MS, sidePanelFrom, uiSettingsKeys, uiSettingsQuery } = await import("../ui-settings");

describe("UI settings' side panel part", () => {
  it("reads the order and collapsed sections from the API's document", () => {
    expect(
      sidePanelFrom({
        sidePanel: { order: ["chats", "favorites"], collapsed: ["shared"] },
        layout: { chatSide: "center", filePanelWidth: null },
        updatedAt: null,
      }),
    ).toEqual({ order: ["chats", "favorites"], collapsed: ["shared"] });
  });

  it("drops ids that don't fit and repeats", () => {
    expect(sidePanelFrom({ sidePanel: { order: ["chats", "chats", "Bad id", 3], collapsed: [] } })).toEqual({ order: ["chats"], collapsed: [] });
  });

  it("has nothing for a document without the side panel, or no document", () => {
    expect(sidePanelFrom({ layout: { chatSide: "right" } })).toBeNull();
    expect(sidePanelFrom(undefined)).toBeNull();
    expect(sidePanelFrom({ sidePanel: { order: "chats" } })).toBeNull();
  });
});

describe("UI settings' layout part", () => {
  it("reads the chat's side and the file panel's width", () => {
    expect(layoutFrom({ layout: { chatSide: "right", filePanelWidth: 560 } })).toEqual({ chatSide: "right", filePanelWidth: 560 });
    expect(layoutFrom({ layout: { chatSide: "center", filePanelWidth: null } })).toEqual({ chatSide: "center", filePanelWidth: null });
  });

  it("reads fields that don't fit as unset", () => {
    expect(layoutFrom({ layout: { chatSide: "left", filePanelWidth: 239 } })).toEqual({ chatSide: null, filePanelWidth: null });
    expect(layoutFrom({ layout: { filePanelWidth: 480.5 } })).toEqual({ chatSide: null, filePanelWidth: null });
    expect(layoutFrom({ layout: { filePanelWidth: "480" } })).toEqual({ chatSide: null, filePanelWidth: null });
  });

  it("reads the chat's width, and leaves it out where the server doesn't keep one", () => {
    expect(layoutFrom({ layout: { chatSide: "center", filePanelWidth: null, chatWidth: 520 } })).toEqual({ chatSide: "center", filePanelWidth: null, chatWidth: 520 });
    expect(layoutFrom({ layout: { chatWidth: null } })).toEqual({ chatSide: null, filePanelWidth: null, chatWidth: null });
    for (const chatWidth of [319, 721, 480.5, "480"]) expect(layoutFrom({ layout: { chatWidth } })?.chatWidth, String(chatWidth)).toBeNull();
    expect(layoutFrom({ layout: {} })).not.toHaveProperty("chatWidth");
  });

  it("has nothing for a document without a layout", () => {
    expect(layoutFrom({ sidePanel: { order: [], collapsed: [] } })).toBeNull();
    expect(layoutFrom(null)).toBeNull();
  });

  it("changes only the fields it names (the API merges the rest)", () => {
    expect(layoutPatch({ chatSide: "right" })).toEqual({ layout: { chatSide: "right" } });
    expect(layoutPatch({ filePanelWidth: null })).toEqual({ layout: { filePanelWidth: null } });
  });

  it("keeps a width the API takes: whole pixels from 240 to 1600", () => {
    expect(clampFilePanelWidth(500.4)).toBe(500);
    expect(clampFilePanelWidth(100)).toBe(240);
    expect(clampFilePanelWidth(4000)).toBe(1600);
  });
});

describe("a change to the panel", () => {
  // One of its own for each test: what waits to be saved is kept by workspace.
  let workspace = "ws_0";
  const document = (collapsed: string[]) => ({ sidePanel: { order: [], collapsed }, layout: { chatSide: "center", filePanelWidth: null }, updatedAt: null });
  /** What was asked of the API, each to be answered when the test says so. */
  let asked: { body: unknown; answer: (value: unknown) => void; fail: (error: Error) => void }[];
  let client: QueryClient;
  const folded = () => sidePanelFrom(client.getQueryData(uiSettingsKeys.settings(workspace)))?.collapsed;
  const settle = () => vi.advanceTimersByTimeAsync(0);

  beforeEach(() => {
    vi.useFakeTimers();
    workspace = `ws_${Number(workspace.slice(3)) + 1}`;
    said.mockReset();
    asked = [];
    request.mockImplementation((_method, _path, body) => new Promise((answer, fail) => asked.push({ body, answer, fail })));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(uiSettingsKeys.settings(workspace), document([]));
  });
  afterEach(() => vi.useRealTimers());

  it("shows at once and is saved after a pause, together with the one after it", async () => {
    changeSidePanel(client, workspace, { collapsed: ["private"] });
    expect(folded()).toEqual(["private"]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
    changeSidePanel(client, workspace, { order: ["private", "chats"] });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked.map((each) => each.body)).toEqual([{ sidePanel: { collapsed: ["private"], order: ["private", "chats"] } }]);
  });

  it("isn't undone by the answer to an earlier one", async () => {
    changeSidePanel(client, workspace, { collapsed: ["private"] });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    // "+ New" opens the section while the fold is still being saved.
    changeSidePanel(client, workspace, { collapsed: [] });
    asked[0]!.answer(document(["private"]));
    await settle();
    expect(folded()).toEqual([]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    asked[1]!.answer(document([]));
    await settle();
    expect(folded()).toEqual([]);
  });

  it("isn't undone by a read that was under way", async () => {
    void client.fetchQuery({ ...uiSettingsQuery(workspace), staleTime: 0 }).catch(() => undefined);
    changeSidePanel(client, workspace, { collapsed: ["private"] });
    asked[0]!.answer(document([]));
    await settle();
    expect(folded()).toEqual(["private"]);
  });

  it("goes back when it can't be saved, and leaves what was changed since", async () => {
    changeSidePanel(client, workspace, { collapsed: ["private"] });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    asked[0]!.fail(new Error("offline"));
    await settle();
    expect(folded()).toEqual([]);
    expect(said).toHaveBeenCalledTimes(1);

    changeSidePanel(client, workspace, { collapsed: ["private"] });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    changeSidePanel(client, workspace, { collapsed: ["private", "chats"] });
    asked[1]!.fail(new Error("offline"));
    await settle();
    expect(folded()).toEqual(["private", "chats"]);
    expect(said).toHaveBeenCalledTimes(2);
  });

  it("goes back alone: what else the document got meanwhile stays", async () => {
    changeSidePanel(client, workspace, { collapsed: ["private"] });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    client.setQueryData(uiSettingsKeys.settings(workspace), (now: object) => ({ ...now, menu: { hidden: ["code"] } }));
    asked[0]!.fail(new Error("offline"));
    await settle();
    expect(folded()).toEqual([]);
    expect(hiddenFrom(client.getQueryData(uiSettingsKeys.settings(workspace)))).toEqual(["code"]);
  });
});

describe("UI settings' menu part", () => {
  it("reads which sections aren't in the menu", () => {
    expect(hiddenFrom({ menu: { hidden: ["code", "tasks"] } })).toEqual(["code", "tasks"]);
    expect(hiddenFrom({ menu: { hidden: [] } })).toEqual([]);
    expect(hiddenFrom({ menu: { hidden: ["code", "code", "Not an id", 3, null] } })).toEqual(["code"]);
  });

  it("has nothing for a server that doesn't keep it", () => {
    for (const document of [undefined, null, {}, { sidePanel: {}, updatedAt: null }, { menu: null }, { menu: {} }, { menu: { hidden: "code" } }]) expect(hiddenFrom(document)).toBeNull();
  });
});

describe("a change to the menu", () => {
  /** The person's document as the API keeps it, and each list it was given. */
  let kept: { hidden: string[] };
  let lists: string[][];
  let workspace = "ws_menu_0";
  let client: QueryClient;
  /** What the API does before it answers; a test makes it wait or fail. */
  let first: (method: string) => Promise<void> | void;
  const document = () => ({ sidePanel: { order: [], collapsed: [] }, layout: { chatSide: "center", filePanelWidth: null }, menu: { hidden: [...kept.hidden] }, updatedAt: "2026-12-27T09:00:00.000Z" });
  const shown = (of = client) => hiddenFrom(of.getQueryData(uiSettingsKeys.settings(workspace)));
  const saved = (count: number) => vi.waitFor(() => expect(lists).toHaveLength(count));
  /** Once the last answer has been taken in. */
  const rest = () => new Promise((resolve) => setTimeout(resolve, 5));
  const open = () => {
    const made = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    made.setQueryData(uiSettingsKeys.settings(workspace), document());
    return made;
  };

  beforeEach(() => {
    workspace = `ws_menu_${Number(workspace.slice(8)) + 1}`;
    said.mockReset();
    kept = { hidden: [] };
    lists = [];
    first = () => undefined;
    request.mockReset();
    request.mockImplementation(async (method, _path, body) => {
      await first(method);
      if (method === "PATCH") {
        kept.hidden = body!.menu!.hidden;
        lists.push(kept.hidden);
      }
      return document();
    });
    client = open();
  });

  it("shows at once, and the list is saved whole", async () => {
    kept.hidden = ["design"];
    client = open();
    changeMenu(client, workspace, "code", true);
    expect(shown()).toEqual(["design", "code"]);
    await saved(1);
    expect(lists).toEqual([["design", "code"]]);
    changeMenu(client, workspace, "design", false);
    expect(shown()).toEqual(["code"]);
    await saved(2);
    expect(lists[1]).toEqual(["code"]);
    await rest();
    expect(shown()).toEqual(["code"]);
    expect(said).not.toHaveBeenCalled();
  });

  it("keeps what another tab changed after this one read the menu", async () => {
    kept.hidden = ["tasks"];
    changeMenu(client, workspace, "code", true);
    // This tab doesn't know of it yet.
    expect(shown()).toEqual(["code"]);
    await saved(1);
    expect(lists).toEqual([["tasks", "code"]]);
    await vi.waitFor(() => expect(shown()).toEqual(["tasks", "code"]));
  });

  it("waits for another tab that is saving right now", async () => {
    vi.resetModules();
    const other = await import("../ui-settings");
    const second = open();
    first = () => new Promise((resolve) => setTimeout(resolve, 5));
    changeMenu(client, workspace, "code", true);
    other.changeMenu(second, workspace, "design", true);
    await saved(2);
    expect(kept.hidden.toSorted()).toEqual(["code", "design"]);
    await vi.waitFor(() => expect(shown(second)).toEqual(kept.hidden));
  });

  it("goes out after the one before it, also in a browser that can't make tabs wait", async () => {
    vi.stubGlobal("navigator", {});
    changeMenu(client, workspace, "tasks", true);
    changeMenu(client, workspace, "code", true);
    changeMenu(client, workspace, "tasks", false);
    expect(shown()).toEqual(["code"]);
    await saved(3);
    expect(lists).toEqual([["tasks"], ["tasks", "code"], ["code"]]);
    await rest();
    expect(shown()).toEqual(["code"]);
    vi.unstubAllGlobals();
  });

  it("keeps a section this app doesn't know, which a newer one hid", async () => {
    kept.hidden = ["sheets"];
    client = open();
    changeMenu(client, workspace, "code", true);
    changeMenu(client, workspace, "code", false);
    await saved(2);
    expect(lists).toEqual([["sheets", "code"], ["sheets"]]);
  });

  it("isn't undone by a read that was asked before it was saved", async () => {
    let save = () => {};
    first = (method) => (method === "PATCH" ? new Promise((resolve) => (save = resolve)) : undefined);
    changeMenu(client, workspace, "code", true);
    await vi.waitFor(() => expect(request.mock.calls.some(([method]) => method === "PATCH")).toBe(true));
    // The window comes back into view while the change is on its way, and what it reads arrives last.
    let arrive = (_document: unknown) => {};
    void client.fetchQuery({ ...uiSettingsQuery(workspace), staleTime: 0, queryFn: () => new Promise<unknown>((resolve) => (arrive = resolve)) }).catch(() => undefined);
    save();
    await saved(1);
    await rest();
    arrive({ ...document(), menu: { hidden: [] } });
    await rest();
    expect(shown()).toEqual(["code"]);
  });

  it("goes back alone when it can't be saved, and says so", async () => {
    kept.hidden = ["design"];
    client = open();
    first = (method) => {
      if (method === "PATCH") throw new Error("offline");
    };
    changeMenu(client, workspace, "code", true);
    expect(shown()).toEqual(["design", "code"]);
    await vi.waitFor(() => expect(shown()).toEqual(["design"]));
    expect(said).toHaveBeenCalledTimes(1);
    expect(said).toHaveBeenCalledWith("Couldn't save your menu.");
  });

  it("leaves a later one alone when an earlier one can't be saved", async () => {
    const seen: (string[] | null)[] = [];
    let tries = 0;
    first = (method) => {
      if (method !== "PATCH") return;
      seen.push(shown());
      if (++tries === 1) throw new Error("offline");
    };
    changeMenu(client, workspace, "tasks", true);
    changeMenu(client, workspace, "code", true);
    await saved(1);
    await vi.waitFor(() => expect(shown()).toEqual(["code"]));
    expect(lists).toEqual([["code"]]);
    // Nor did it come back for a moment.
    for (const list of seen) expect(list).toContain("code");
    expect(said).toHaveBeenCalledTimes(1);
  });

  it("keeps an earlier one that was saved, when a later one can't be", async () => {
    let tries = 0;
    first = (method) => {
      if (method === "PATCH" && ++tries === 2) throw new Error("offline");
    };
    changeMenu(client, workspace, "tasks", true);
    changeMenu(client, workspace, "code", true);
    await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(1));
    expect(lists).toEqual([["tasks"]]);
    expect(shown()).toEqual(["tasks"]);
  });

  it("shows what is saved after several that couldn't be", async () => {
    kept.hidden = ["design"];
    client = open();
    first = () => {
      throw new Error("offline");
    };
    changeMenu(client, workspace, "tasks", true);
    changeMenu(client, workspace, "design", false);
    await vi.waitFor(() => expect(said).toHaveBeenCalledTimes(2));
    expect(shown()).toEqual(["design"]);
  });
});
