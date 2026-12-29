import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { forgetPerson, isUnkeyedItemKey, personKey, setStoragePerson, storagePerson } from "../person-storage";

/** The tests run in Node: a Storage of a Map. */
function memoryStorage() {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
  };
}

beforeAll(() => {
  Object.defineProperty(globalThis, "localStorage", { value: memoryStorage(), configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: memoryStorage(), configurable: true });
});

afterEach(() => {
  forgetPerson(storagePerson());
  localStorage.clear();
  sessionStorage.clear();
});

describe("person storage", () => {
  it("keys what a device keeps by the signed-in person", () => {
    setStoragePerson("alex");
    expect(personKey("otterflo.files.ws1.tabs")).toBe("otterflo.files.ws1.tabs@alex");
    setStoragePerson("sam");
    expect(personKey("otterflo.files.ws1.tabs")).toBe("otterflo.files.ws1.tabs@sam");
  });

  it("drops keys from before they were per person once someone signs in", () => {
    setStoragePerson(null);
    localStorage.setItem("otterflo.files.ws1.tabs", "[]");
    localStorage.setItem("otterflo.search.recent.ws1", "[]");
    localStorage.setItem("otterflo.shell.side-panel-width", "270");
    setStoragePerson("alex");
    expect(localStorage.getItem("otterflo.files.ws1.tabs")).toBeNull();
    expect(localStorage.getItem("otterflo.search.recent.ws1")).toBeNull();
    expect(localStorage.getItem("otterflo.shell.side-panel-width")).toBe("270");
  });

  it("forgets only the person who signs out", () => {
    localStorage.setItem("otterflo.files.ws1.tabs@alex", "[]");
    localStorage.setItem("otterflo.files.ws1.tabs@sam", "[]");
    setStoragePerson("alex");
    forgetPerson("alex");
    expect(localStorage.getItem("otterflo.files.ws1.tabs@alex")).toBeNull();
    expect(localStorage.getItem("otterflo.files.ws1.tabs@sam")).toBe("[]");
    expect(storagePerson()).toBeNull();
  });

  // Security review 2026-12-08: what a device kept for someone goes when they sign out, chat tabs too.
  it("forgets the chat tabs and run groups of the person who signs out", () => {
    localStorage.setItem("otterflo.chat-tabs.alex.ws1", "{}");
    localStorage.setItem("otterflo.chat-tabs.sam.ws1", "{}");
    localStorage.setItem("otterflo.tasks.ws1.runGroups@alex", "[]");
    localStorage.setItem("otterflo.tasks.ws1.runGroups", "[]");
    setStoragePerson("alex");
    forgetPerson("alex");
    expect(localStorage.getItem("otterflo.chat-tabs.alex.ws1")).toBeNull();
    expect(localStorage.getItem("otterflo.tasks.ws1.runGroups@alex")).toBeNull();
    expect(localStorage.getItem("otterflo.tasks.ws1.runGroups")).toBeNull();
    expect(localStorage.getItem("otterflo.chat-tabs.sam.ws1")).toBe("{}");
  });

  it("forgets what this tab kept of them too: words they hadn't sent, messages that waited", () => {
    sessionStorage.setItem("otterflo.chats.draft.ws1@alex.home", '{"text":"Half a sentence"}');
    sessionStorage.setItem("otterflo.chats.draft.ws1@alex.chat-1", '{"text":"And another"}');
    sessionStorage.setItem("otterflo.chats.queue.ws1@alex", "[]");
    sessionStorage.setItem("otterflo.chats.draft.ws1@sam.home", '{"text":"Sam\'s"}');
    setStoragePerson("alex");
    forgetPerson("alex");
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem("otterflo.chats.draft.ws1@sam.home")).toBe('{"text":"Sam\'s"}');
  });

  it("forgets which chat the tab showed, and nothing of somebody whose id starts alike or of the tab itself", () => {
    sessionStorage.setItem("otterflo.chat-here.ws1@alex", "chat-1");
    sessionStorage.setItem("otterflo.chats.draft.ws1@alexandra.new", '{"text":"Hers"}');
    sessionStorage.setItem("otterflo.live-session", "tab");
    setStoragePerson("alex");
    forgetPerson("alex");
    const left = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index));
    expect(left).toEqual(["otterflo.chats.draft.ws1@alexandra.new", "otterflo.live-session"]);
  });

  it("knows the old unkeyed keys", () => {
    expect(isUnkeyedItemKey("otterflo.tasks.ws1.runGroups")).toBe(true);
    expect(isUnkeyedItemKey("otterflo.tasks.ws1.runGroups@alex")).toBe(false);
    expect(isUnkeyedItemKey("otterflo.files.ws1.tabs")).toBe(true);
    expect(isUnkeyedItemKey("otterflo.files.ws1.tabs@alex")).toBe(false);
    expect(isUnkeyedItemKey("otterflo.chats.queue.ws1")).toBe(true);
    expect(isUnkeyedItemKey("otterflo.files.layout")).toBe(false);
  });
});
