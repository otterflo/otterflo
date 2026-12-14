import { describe, expect, it } from "vitest";
import { MAX_RANGE, parseTaskRange, RANGE_DASH, rangeLabel, sharedTitle, titleInRange } from "../range";

describe("a range of tasks", () => {
  it("reads two keys of one team, the second after the first", () => {
    expect(parseTaskRange("GEN-2", "GEN-5")).toEqual({ prefix: "GEN", from: 2, to: 5, keys: ["GEN-2", "GEN-3", "GEN-4", "GEN-5"] });
    expect(parseTaskRange("gen-2", "GEN-3")?.keys).toEqual(["GEN-2", "GEN-3"]);
    expect(rangeLabel(parseTaskRange("GEN-2", "GEN-5")!)).toBe("GEN-2 – GEN-5");
  });

  it("refuses another team, the same key, a backwards one, a long one and anything that isn't a key", () => {
    expect(parseTaskRange("GEN-2", "FIN-5")).toBeNull();
    expect(parseTaskRange("GEN-2", "GEN-2")).toBeNull();
    expect(parseTaskRange("GEN-5", "GEN-2")).toBeNull();
    expect(parseTaskRange("GEN-1", `GEN-${MAX_RANGE + 1}`)).toBeNull();
    expect(parseTaskRange("GEN-1", `GEN-${MAX_RANGE}`)?.keys).toHaveLength(MAX_RANGE);
    expect(parseTaskRange("Launch plan.md", "GEN-2")).toBeNull();
  });

  it("joins its links with an en dash or a hyphen alone", () => {
    for (const text of [" – ", "-", "  -  ", "–"]) expect(RANGE_DASH.test(text)).toBe(true);
    for (const text of [" — ", " to ", " and ", " – and "]) expect(RANGE_DASH.test(text)).toBe(false);
  });
});

describe("a range's title", () => {
  const swarm = "Swarm test (retry): check the product overview";

  it("is the words its tasks' titles share, cut at a word, without the joining punctuation", () => {
    const titles = [`${swarm}: Marketing`, `${swarm}: Sales`, `${swarm} — Support`];
    expect(sharedTitle(titles)).toBe(swarm);
    expect(titleInRange(`${swarm}: Marketing`, swarm)).toBe("Marketing");
    expect(titleInRange(`${swarm} — Support`, swarm)).toBe("Support");
  });

  it("is nothing when they share too little, and a title stays whole then", () => {
    expect(sharedTitle(["Draft emails", "Draw the logo"])).toBeNull();
    expect(sharedTitle([swarm])).toBeNull();
    expect(titleInRange("Draft emails", null)).toBe("Draft emails");
    // Every title the same: that title, and each sub-row keeps it.
    expect(sharedTitle([swarm, swarm])).toBe(swarm);
    expect(titleInRange(swarm, swarm)).toBe(swarm);
  });

  it("never cuts a word in two", () => {
    expect(sharedTitle(["Check the product overview", "Check the production line"])).toBe("Check the");
  });
});
