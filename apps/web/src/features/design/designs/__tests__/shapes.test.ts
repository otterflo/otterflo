import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShapeStore } from "../shapes";

const KEY = "otterflo.designs.shapes.acme";

describe("the shapes this device has seen", () => {
  let stored: Map<string, string>;
  beforeEach(() => {
    vi.useFakeTimers();
    stored = new Map();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("remembers a design's shape for the next visit, writing what comes together once", () => {
    const shapes = createShapeStore(KEY);
    const heard = vi.fn();
    shapes.subscribe(heard);
    shapes.set("post", 1);
    shapes.set("one-pager", 792 / 612);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(stored.size).toBe(0);
    vi.runAllTimers();
    expect(createShapeStore(KEY).get()).toEqual({ post: 1, "one-pager": 1.294 });
  });

  it("says nothing when it knew that already, and leaves out what is no shape", () => {
    const shapes = createShapeStore(KEY);
    shapes.set("post", 0.80002);
    const heard = vi.fn();
    shapes.subscribe(heard);
    shapes.set("post", 0.80004);
    shapes.set("empty", 0);
    shapes.set("broken", Number.NaN);
    shapes.set("endless", Number.POSITIVE_INFINITY);
    expect(heard).not.toHaveBeenCalled();
    expect(shapes.get()).toEqual({ post: 0.8 });
  });

  it("forgets the ones it learned first", () => {
    const shapes = createShapeStore(KEY);
    for (let index = 0; index < 510; index++) shapes.set(`design-${index}`, 1);
    shapes.set("design-20", 0.5);
    const ids = Object.keys(shapes.get());
    expect(ids).toHaveLength(500);
    expect(ids).not.toContain("design-9");
    expect(ids.at(-1)).toBe("design-20");
  });

  it("starts anew when what is stored isn't what it wrote", () => {
    stored.set(KEY, '{"post":"tall"}');
    expect(createShapeStore(KEY).get()).toEqual({});
    stored.set(KEY, "[1,2]");
    expect(createShapeStore(KEY).get()).toEqual({});
  });
});
