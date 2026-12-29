import { describe, expect, it } from "vitest";
import { namedIn, partOf } from "../named";
import type { MemoryPart } from "../types";

const part = (over: { facts?: string[]; past?: string[]; path: string }) => ({ path: over.path, facts: (over.facts ?? []).map((id) => ({ id })), past: (over.past ?? []).map((id) => ({ id })) }) as unknown as MemoryPart;

describe("a memory's address", () => {
  it("names it in the hash", () => {
    expect(namedIn("#memory-m_7q2x9k4d1w")).toBe("m_7q2x9k4d1w");
    expect(namedIn("memory-m_7q2x9k4d1w")).toBe("m_7q2x9k4d1w");
    expect(namedIn("#plugins")).toBeNull();
    expect(namedIn("")).toBeNull();
  });

  it("is found in the file it is in, also when it isn't true anymore", () => {
    const parts = [part({ path: "/MEMORY.md", facts: ["a"] }), part({ path: "/Sales/MEMORY.md", facts: ["b"], past: ["c"] })];
    expect(partOf(parts, "c")?.path).toBe("/Sales/MEMORY.md");
    expect(partOf(parts, "a")?.path).toBe("/MEMORY.md");
  });

  it("leads nowhere once it is gone, or in a file this person can't open", () => {
    expect(partOf([part({ path: "/MEMORY.md", facts: ["a"] })], "gone")).toBeNull();
    expect(partOf(undefined, "a")).toBeNull();
    expect(partOf([], null)).toBeNull();
  });
});
