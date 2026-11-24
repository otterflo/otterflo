import { beforeEach, describe, expect, it } from "vitest";
import type { readStored, writeStored } from "@/lib/local-storage";
import { recentSearches, resetRecentSearches } from "../recent";

/** A fake localStorage behind readStored and writeStored, which can refuse writes. */
function fakeStorage(initial: Record<string, unknown> = {}, { failWrites = false } = {}) {
  const data = new Map(Object.entries(initial));
  const read: typeof readStored = (key, fallback, isValid) => {
    const value = data.get(key);
    return isValid(value) ? value : fallback;
  };
  const write: typeof writeStored = (key, value) => {
    if (failWrites) return; // writeStored never throws: a full or blocked storage keeps nothing.
    if (value === undefined) data.delete(key);
    else data.set(key, value);
  };
  return { data, storage: { read, write } };
}

describe("recent searches on this device", () => {
  beforeEach(() => resetRecentSearches());

  it("reads what the workspace had, adds the newest first and tells who listens", () => {
    const { data, storage } = fakeStorage({ "otterflo.search.recent.w1": ["pricing FAQ"] });
    const store = recentSearches("w1", storage);
    expect(store.get()).toEqual(["pricing FAQ"]);
    let calls = 0;
    const stop = store.subscribe(() => calls++);
    store.add("churn");
    expect(store.get()).toEqual(["churn", "pricing FAQ"]);
    expect(data.get("otterflo.search.recent.w1")).toEqual(["churn", "pricing FAQ"]);
    expect(calls).toBe(1);
    // The same search again changes nothing, so nobody is told.
    store.add("churn");
    expect(calls).toBe(1);
    stop();
    store.add("Ferro");
    expect(calls).toBe(1);
  });

  it("keeps each workspace's own, shares one store per workspace, and forgets one on request", () => {
    const { data, storage } = fakeStorage();
    recentSearches("w1", storage).add("churn");
    recentSearches("w2", storage).add("launch");
    expect(recentSearches("w1", storage)).toBe(recentSearches("w1"));
    expect(recentSearches("w1").get()).toEqual(["churn"]);
    expect(recentSearches("w2").get()).toEqual(["launch"]);
    recentSearches("w2").remove("launch");
    expect(recentSearches("w2").get()).toEqual([]);
    expect(data.has("otterflo.search.recent.w2")).toBe(false);
  });

  it("ignores what isn't a list of searches, and still works when storage keeps nothing", () => {
    const { storage } = fakeStorage({ "otterflo.search.recent.w1": [1, 2] }, { failWrites: true });
    const store = recentSearches("w1", storage);
    expect(store.get()).toEqual([]);
    store.add("churn");
    expect(store.get()).toEqual(["churn"]);
  });
});
