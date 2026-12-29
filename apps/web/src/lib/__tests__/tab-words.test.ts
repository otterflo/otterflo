import { afterEach, describe, expect, it, vi } from "vitest";
import { setStoragePerson } from "../person-storage";
import { tabWords, wordsAfter } from "../tab-words";

const session = () => {
  const items = new Map<string, string>();
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) };
};

describe("words kept for a field", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setStoragePerson(null);
  });

  it("are there again after a reload, for the same person only", () => {
    const storage = session();
    vi.stubGlobal("sessionStorage", storage);
    setStoragePerson("u_alex");
    tabWords.set("comment.DEV-1", "Half a sentence");
    expect(tabWords.get("comment.DEV-1")).toBe("Half a sentence");
    // Signing out forgets what ends with the person's id (lib/person-storage.ts).
    expect([...storage.items.keys()]).toEqual(["otterflo.words.comment.DEV-1@u_alex"]);
    setStoragePerson("u_sam");
    expect(tabWords.get("comment.DEV-1")).toBeNull();
    setStoragePerson("u_alex");
    tabWords.set("comment.DEV-1", null);
    expect(storage.items.size).toBe(0);
  });

  it("stay for as long as the page is there where nothing can be stored", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => undefined,
    });
    tabWords.set("new-task.title", "Call Kestrel");
    expect(tabWords.get("new-task.title")).toBe("Call Kestrel");
    tabWords.set("new-task.title", null);
    expect(tabWords.get("new-task.title")).toBeNull();
  });

  it("leaves what was typed behind what went", () => {
    expect(wordsAfter("First.", "First.")).toBe("");
    expect(wordsAfter("First.\nSecond, half", "First.")).toBe("Second, half");
    // Somebody went on writing in it: all of it stays.
    expect(wordsAfter("The first.", "First.")).toBe("The first.");
  });
});
