import { afterEach, describe, expect, it, vi } from "vitest";
import { oneTabAtATime } from "../one-tab";

/** What the browser does for all tabs of an address: who asks for a name that is taken waits. */
function locks() {
  const last = new Map<string, Promise<unknown>>();
  return {
    request: (name: string, work: () => Promise<unknown>) => {
      const mine = (last.get(name) ?? Promise.resolve()).then(work);
      last.set(name, mine.catch(() => undefined));
      return mine;
    },
  };
}

/** Continue as both steps do it: look first, and make what isn't there. */
function company() {
  const made: string[] = [];
  const goOn = async (tab: string) => {
    const there = made.length > 0;
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (!there) made.push(tab);
    return tab;
  };
  return { made, goOn };
}

afterEach(() => vi.unstubAllGlobals());

describe("Continue in two tabs at once", () => {
  it("makes one of each, and answers both", async () => {
    vi.stubGlobal("navigator", { locks: locks() });
    const { made, goOn } = company();
    expect(await Promise.all([oneTabAtATime("w1", () => goOn("one")), oneTabAtATime("w1", () => goOn("two"))])).toEqual(["one", "two"]);
    expect(made).toEqual(["one"]);
  });

  it("doesn't wait for another company, nor after a try that failed", async () => {
    vi.stubGlobal("navigator", { locks: locks() });
    const { goOn } = company();
    const never = oneTabAtATime("w1", () => new Promise(() => {}));
    expect(await oneTabAtATime("w2", () => goOn("other"))).toBe("other");
    await expect(oneTabAtATime("w3", () => Promise.reject(new Error("no connection")))).rejects.toThrow("no connection");
    expect(await oneTabAtATime("w3", () => goOn("again"))).toBe("again");
    expect(never).toBeInstanceOf(Promise);
  });

  it("just goes on where the browser has no locks", async () => {
    vi.stubGlobal("navigator", {});
    expect(await oneTabAtATime("w1", () => company().goOn("one"))).toBe("one");
  });
});
