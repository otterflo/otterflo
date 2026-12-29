import { describe, expect, it } from "vitest";
import { Turns } from "../in-turns";

/** Work that ends when the test says so. */
function works() {
  const started: string[] = [];
  const ends = new Map<string, () => void>();
  const fails = new Map<string, (error: Error) => void>();
  const work = (name: string) => () =>
    new Promise<string>((resolve, reject) => {
      started.push(name);
      ends.set(name, () => resolve(name));
      fails.set(name, reject);
    });
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  return {
    started,
    work,
    end: async (name: string) => {
      ends.get(name)!();
      await settle();
    },
    fail: async (name: string) => {
      fails.get(name)!(new Error(name));
      await settle();
    },
  };
}

describe("a few at a time", () => {
  it("starts no more than there are turns, and goes on when one ends or fails", async () => {
    const { started, work, end, fail } = works();
    const turns = new Turns(2);
    const all = ["a", "b", "c", "d"].map((name) => turns.run(work(name)).catch((error: Error) => `no ${error.message}`));
    expect(started).toEqual(["a", "b"]);
    await end("b");
    expect(started).toEqual(["a", "b", "c"]);
    await fail("a");
    expect(started).toEqual(["a", "b", "c", "d"]);
    await end("c");
    await end("d");
    expect(await Promise.all(all)).toEqual(["no a", "b", "c", "d"]);
  });

  it("does only what someone looks at, in the order it was asked for, and the rest once they look there", async () => {
    const { started, work, end } = works();
    const turns = new Turns(1);
    const seen = new Set(["a", "c", "d"]);
    for (const name of ["a", "b", "c", "d"]) void turns.run(work(name), { isWanted: () => seen.has(name) });
    await end("a");
    await end("c");
    await end("d");
    expect(started).toEqual(["a", "c", "d"]);
    seen.add("b");
    turns.look();
    expect(started).toEqual(["a", "c", "d", "b"]);
  });

  it("starts as many as there are turns when someone looks", () => {
    const { started, work } = works();
    const turns = new Turns(2);
    let isSeen = false;
    for (const name of ["a", "b", "c"]) void turns.run(work(name), { isWanted: () => isSeen });
    expect(started).toEqual([]);
    isSeen = true;
    turns.look();
    expect(started).toEqual(["a", "b"]);
  });

  it("forgets what nobody waits for anymore, and gives its turn to the next", async () => {
    const { started, work, end } = works();
    const turns = new Turns(1);
    void turns.run(work("a"));
    const gone = new AbortController();
    const b = turns.run(work("b"), { signal: gone.signal });
    void turns.run(work("c"));
    gone.abort();
    await expect(b).rejects.toThrow();
    await end("a");
    expect(started).toEqual(["a", "c"]);
    // One that is over before it begins never runs.
    await expect(turns.run(work("d"), { signal: gone.signal })).rejects.toThrow();
    await end("c");
    expect(started).toEqual(["a", "c"]);
  });

  it("isn't stopped by work that throws at once", async () => {
    const turns = new Turns(1);
    const thrown = turns.run(() => {
      throw new Error("no");
    });
    await expect(thrown).rejects.toThrow("no");
    await expect(turns.run(async () => "yes")).resolves.toBe("yes");
  });
});
