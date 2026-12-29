import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_COMPANY, readDraft, storeDrafts, writeDraft } from "../draft";

/** The device's storage, as far as a draft needs it. */
const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
  vi.stubGlobal("window", { localStorage: globalThis.localStorage });
});
afterEach(() => {
  for (const key of ["a", "b"]) writeDraft(key, null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** The same module as after a reload: it holds nothing yet. */
const reloaded = async () => {
  vi.resetModules();
  return import("../draft");
};

describe("what somebody typed and hasn't confirmed", () => {
  it("is there again after a reload", async () => {
    writeDraft("a", { ...EMPTY_COMPANY, website: "acme.exam" });
    vi.advanceTimersByTime(300);
    expect((await reloaded()).readDraft("a", EMPTY_COMPANY)).toEqual({ ...EMPTY_COMPANY, website: "acme.exam" });
  });

  it("is stored at once when the page goes, not only after a pause", async () => {
    writeDraft("a", { ...EMPTY_COMPANY, website: "acme.exam" });
    expect(kept.size).toBe(0);
    storeDrafts();
    expect((await reloaded()).readDraft("a", EMPTY_COMPANY)?.website).toBe("acme.exam");
  });

  it("is each person's and each company's own", () => {
    writeDraft("a", { ...EMPTY_COMPANY, website: "acme.example" });
    expect(readDraft("b", EMPTY_COMPANY)).toBeNull();
  });

  it("is forgotten once it is confirmed, and after a day", async () => {
    writeDraft("a", { ...EMPTY_COMPANY, blank: true });
    vi.advanceTimersByTime(300);
    const later = await reloaded();
    expect(later.readDraft("a", EMPTY_COMPANY, Date.now() + 23 * 60 * 60 * 1000)).not.toBeNull();
    expect(later.readDraft("a", EMPTY_COMPANY, Date.now() + 25 * 60 * 60 * 1000)).toBeNull();
    // Nothing of it stays on the device.
    expect(kept.size).toBe(0);
    writeDraft("a", { ...EMPTY_COMPANY, blank: true });
    vi.advanceTimersByTime(300);
    writeDraft("a", null);
    expect(kept.size).toBe(0);
    expect(readDraft("a", EMPTY_COMPANY)).toBeNull();
  });

  it("isn't stored after all when it was forgotten in the meantime", () => {
    writeDraft("a", { ...EMPTY_COMPANY, blank: true });
    writeDraft("a", null);
    vi.advanceTimersByTime(1_000);
    expect(kept.size).toBe(0);
  });

  it("gets what it doesn't have yet, and nothing from what isn't a draft", async () => {
    kept.set("otterflo.onboarding.draft.a", JSON.stringify({ at: Date.now(), draft: { website: "acme.example" } }));
    kept.set("otterflo.onboarding.draft.b", JSON.stringify(["something else"]));
    const { readDraft: read } = await reloaded();
    expect(read("a", EMPTY_COMPANY)).toEqual({ ...EMPTY_COMPANY, website: "acme.example" });
    expect(read("b", EMPTY_COMPANY)).toBeNull();
  });
});
