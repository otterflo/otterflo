import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "otterflo.designs.by-hand";
const kept = new Map<string, string>();

/** The module as a page that opens reads it: it knows nothing but what the device kept. */
async function opened() {
  vi.resetModules();
  const { editByHand, useByHand } = await import("../by-hand");
  const Shown = () => createElement("i", null, useByHand() ? "on" : "off");
  return { editByHand, shown: () => renderToStaticMarkup(createElement(Shown)) };
}

describe("editing by hand", () => {
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    });
    return () => vi.unstubAllGlobals();
  });

  it("is off until someone turns it on, and the device keeps it", async () => {
    const first = await opened();
    expect(first.shown()).toBe("<i>off</i>");
    first.editByHand(true);
    expect(first.shown()).toBe("<i>on</i>");
    expect(kept.get(KEY)).toBe("true");
    expect((await opened()).shown()).toBe("<i>on</i>");
  });

  it("works for this page where nothing can be kept", async () => {
    vi.stubGlobal("localStorage", undefined);
    const page = await opened();
    expect(page.shown()).toBe("<i>off</i>");
    page.editByHand(true);
    expect(page.shown()).toBe("<i>on</i>");
  });

  it("says what a click does, and to someone who can only read, what there is to see", async () => {
    const { byHandLabel } = await import("../by-hand");
    expect([byHandLabel(false, true), byHandLabel(true, true)]).toEqual(["Edit by hand", "Hide the tools"]);
    expect([byHandLabel(false, false), byHandLabel(true, false)]).toEqual(["Show layers and details", "Hide layers and details"]);
  });
});
