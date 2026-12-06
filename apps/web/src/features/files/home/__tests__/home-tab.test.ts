import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilesStore } from "../../files-store";
import { HOME_ID, isHome, workbenchView } from "../home-tab";

describe("workbenchView", () => {
  it("shows the tab in view, else the chat the address names, else Home", () => {
    expect(workbenchView({ activeTab: "n-plan", chatId: null })).toBe("tab");
    expect(workbenchView({ activeTab: "n-plan", chatId: "chat-1" })).toBe("tab");
    expect(workbenchView({ activeTab: null, chatId: "chat-1" })).toBe("chat");
    expect(workbenchView({ activeTab: null, chatId: undefined })).toBe("home");
  });

  it("knows Home's id, which no node id can be", () => {
    expect(isHome(HOME_ID)).toBe(true);
    expect(isHome("4f0e2a77-0000-4000-8000-000000000000")).toBe(false);
    expect(isHome(null)).toBe(false);
  });
});

describe("FilesStore.goHome", () => {
  const saved = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  beforeEach(() => {
    saved.clear();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => void saved.set(key, value),
        removeItem: (key: string) => saved.delete(key),
      },
    });
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("takes the tab out of view and keeps the tabs for the next file", () => {
    const store = new FilesStore("ws-home");
    store.openFile("n-plan");
    store.openFile("n-brief");
    store.goHome();
    expect(store.getSnapshot().tabs).toEqual({ tabs: ["n-plan", "n-brief"], active: null });
    expect(store.getSnapshot().selectedId).toBe(HOME_ID);
    // The next file comes back with the others.
    store.openFile("n-notes");
    expect(store.getSnapshot().tabs).toEqual({ tabs: ["n-plan", "n-brief", "n-notes"], active: "n-notes" });
    expect(store.getSnapshot().selectedId).toBe("n-notes");
  });

  it("changes nothing when Home already shows", () => {
    const store = new FilesStore("ws-home-2");
    store.goHome();
    let changes = 0;
    store.subscribe(() => changes++);
    store.goHome();
    expect(changes).toBe(0);
  });

  it("keeps Home's row selected while the tree prunes what is gone", () => {
    const store = new FilesStore("ws-home-3");
    store.goHome();
    store.prune((id) => isHome(id));
    expect(store.getSnapshot().selectedId).toBe(HOME_ID);
  });
});
