import { describe, expect, it } from "vitest";
import type { Binding, BindingResult } from "@otterflo/design";
import { bindingsSignature, liveLayers, liveState, mergeResults } from "../results";

const binding: Binding = { source: "s1", sql: "select 1 as v", shape: "value", fields: { value: "v" }, refresh: "hourly" };

function result(id: string, overrides: Partial<BindingResult> = {}): BindingResult {
  return { id, status: "ok", columns: [{ name: "v", access: "visible" }], rows: [{ v: 1 }], refreshedAt: "2026-11-25T09:00:00Z", ms: 41, ...overrides };
}

describe("bindingsSignature", () => {
  it("changes with a binding's source or query, not its look", () => {
    const base = bindingsSignature({ a: binding });
    expect(bindingsSignature({ a: { ...binding, title: "New title", refresh: "daily" } })).toBe(base);
    expect(bindingsSignature({ a: { ...binding, sql: "select 2 as v" } })).not.toBe(base);
    expect(bindingsSignature({ a: { ...binding, source: "s2" } })).not.toBe(base);
  });

  it("doesn't depend on key order", () => {
    expect(bindingsSignature({ a: binding, b: binding })).toBe(bindingsSignature({ b: binding, a: binding }));
  });
});

describe("mergeResults", () => {
  it("keeps other bindings when one is refreshed", () => {
    const merged = mergeResults(
      { results: [result("a"), result("b")], audiences: { a: [1], b: [2] } },
      { results: [result("b", { ms: 12 })], audiences: { b: [3] } },
    );
    expect(merged.results.map((item) => [item.id, item.ms])).toEqual([
      ["a", 41],
      ["b", 12],
    ]);
    expect(merged.audiences).toEqual({ a: [1], b: [3] });
  });

  it("takes the answer when there was none", () => {
    const next = { results: [result("a")], audiences: [] };
    expect(mergeResults(undefined, next)).toBe(next);
  });
});

describe("liveState", () => {
  it("reads each status", () => {
    expect(liveState(result("a"), false)).toEqual({ tone: "live", label: "Live" });
    expect(liveState(result("a", { status: "masked" }), false).tone).toBe("masked");
    expect(liveState(result("a", { status: "hidden" }), false).label).toBe("Hidden for you");
    expect(liveState(result("a", { status: "error", error: "x" }), false).tone).toBe("error");
  });

  it("says when it is loading or hasn't run", () => {
    expect(liveState(undefined, true).label).toBe("Loading");
    expect(liveState(undefined, false).label).toBe("Not run yet");
  });
});

describe("liveLayers", () => {
  it("counts bound layers whose binding exists", () => {
    const artboards = [
      { id: "k3f9x2ab", html: '<div data-artboard data-oid="k3f9x2ab"><div data-oid="aaaaaa" data-bind="rv7k2m"></div><div data-oid="bbbbbb" data-bind="gone00"></div></div>' },
      { id: "p0q1r2cd", html: '<div data-artboard data-oid="p0q1r2cd"><p data-oid="cccccc" data-bind="rv7k2m">x</p></div>' },
    ];
    expect(liveLayers(artboards, { rv7k2m: binding })).toEqual([
      { artboard: "k3f9x2ab", oid: "aaaaaa", bind: "rv7k2m" },
      { artboard: "p0q1r2cd", oid: "cccccc", bind: "rv7k2m" },
    ]);
  });
});
