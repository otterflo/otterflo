import { describe, expect, it } from "vitest";
import { createPageKit } from "@/features/files/editor/page/extensions";
import { withDescription } from "@/features/tasks/task-text";
import { alignBlocks, matchBlocks, mergePages } from "../page-merge";

const kit = createPageKit();
const merge = (base: string, theirs: string, ours: string) => mergePages(base, theirs, ours, kit);

const BASE = ["# Spring launch brief", "Goals for the launch.", "- 10,000 signups\n- Featured in the Outdoors list", "## Timeline", "Dec 25: launch."].join("\n\n") + "\n";

/** The base with one block's text swapped. */
const swap = (text: string, from: string, to: string) => {
  expect(text.includes(from)).toBe(true);
  return text.replace(from, to);
};

describe("matching blocks", () => {
  it("pairs equal blocks in order, prefix, suffix and the middle", () => {
    expect(matchBlocks(["a", "b", "c", "d"], ["a", "x", "c", "d"])).toEqual([
      [0, 0],
      [2, 2],
      [3, 3],
    ]);
    expect(matchBlocks(["a", "b"], ["b", "a"])).toHaveLength(1);
    expect(matchBlocks([], ["a"])).toEqual([]);
  });

  it("pairs changed blocks in place, and marks added and deleted ones", () => {
    const alignment = alignBlocks(["a", "b", "c"], ["a", "B", "x", "c"]);
    expect(alignment.rep[0]).toEqual({ kept: true, to: [0] });
    expect(alignment.rep[1]).toEqual({ kept: false, to: [1] });
    expect(alignment.ins[2]).toEqual([2]);
    const deleted = alignBlocks(["a", "b", "c"], ["a", "c"]);
    expect(deleted.rep[1]).toEqual({ kept: false, to: [] });
  });
});

describe("three-way merge by block", () => {
  it("keeps the room's page when nothing changed outside", () => {
    const ours = swap(BASE, "Goals for the launch.", "Goals for the launch, in short.");
    expect(merge(BASE, BASE, ours)).toBe(ours);
  });

  it("takes theirs when the room changed nothing", () => {
    const theirs = swap(BASE, "Dec 25: launch.", "Dec 26: launch.");
    expect(merge(BASE, theirs, BASE)).toBe(theirs);
  });

  it("takes the one copy when both made the same change", () => {
    const both = swap(BASE, "Dec 25: launch.", "Dec 26: launch.");
    expect(merge(BASE, both, both)).toBe(both);
  });

  it("takes theirs for blocks only they changed and keeps ours for blocks only the room changed", () => {
    const theirs = swap(BASE, "Dec 25: launch.", "Dec 26: launch, with the waitlist email.");
    const ours = swap(BASE, "Goals for the launch.", "Goals for the launch, in short.");
    const merged = merge(BASE, theirs, ours);
    expect(merged).toContain("Dec 26: launch, with the waitlist email.");
    expect(merged).toContain("Goals for the launch, in short.");
    expect(merged).toBe(swap(theirs, "Goals for the launch.", "Goals for the launch, in short."));
  });

  it("takes theirs for a block both changed", () => {
    const theirs = swap(BASE, "Goals for the launch.", "Goals, as Claude Code wrote them.");
    const ours = swap(BASE, "Goals for the launch.", "Goals, as Sam typed them.");
    expect(merge(BASE, theirs, ours)).toBe(theirs);
  });

  it("deletes a block they deleted and the room left alone", () => {
    const theirs = swap(BASE, "## Timeline\n\n", "");
    const ours = swap(BASE, "Goals for the launch.", "Goals for the launch, in short.");
    const merged = merge(BASE, theirs, ours);
    expect(merged).not.toContain("## Timeline");
    expect(merged).toContain("Goals for the launch, in short.");
  });

  it("deletes a block the room deleted and they left alone", () => {
    const theirs = swap(BASE, "Dec 25: launch.", "Dec 26: launch.");
    const ours = swap(BASE, "Goals for the launch.\n\n", "");
    const merged = merge(BASE, theirs, ours);
    expect(merged).not.toContain("Goals for the launch.");
    expect(merged).toContain("Dec 26: launch.");
  });

  it("takes theirs when they deleted a block the room changed", () => {
    const theirs = swap(BASE, "Goals for the launch.\n\n", "");
    const ours = swap(BASE, "Goals for the launch.", "Goals for the launch, in short.");
    expect(merge(BASE, theirs, ours)).toBe(theirs);
  });

  it("brings back a block the room deleted when they changed it", () => {
    const theirs = swap(BASE, "Goals for the launch.", "Goals, rewritten.");
    const ours = swap(BASE, "Goals for the launch.\n\n", "");
    expect(merge(BASE, theirs, ours)).toBe(theirs);
  });

  it("keeps blocks both added in the same place, the room's first, and one copy of the same block", () => {
    const theirs = BASE + "\nFrom the agent.\n";
    const ours = BASE + "\nFrom Sam.\n";
    const merged = merge(BASE, theirs, ours);
    expect(merged.indexOf("From Sam.")).toBeGreaterThan(merged.indexOf("Dec 25: launch."));
    expect(merged.indexOf("From the agent.")).toBeGreaterThan(merged.indexOf("From Sam."));
    const same = BASE + "\nThe same line.\n";
    expect(merge(BASE, same, same)).toBe(same);
    const twice = merge(BASE, BASE + "\nShared.\n\nTheirs only.\n", BASE + "\nShared.\n");
    expect(twice.match(/Shared\./g)).toHaveLength(1);
    expect(twice).toContain("Theirs only.");
  });

  it("keeps additions on both sides in different places", () => {
    const theirs = BASE + "\n## Risks\n\nStore review can take 3 days.\n";
    const ours = swap(BASE, "## Timeline", "A new paragraph from Sam.\n\n## Timeline");
    const merged = merge(BASE, theirs, ours);
    expect(merged.indexOf("A new paragraph from Sam.")).toBeLessThan(merged.indexOf("## Timeline"));
    expect(merged).toContain("## Risks\n\nStore review can take 3 days.");
  });

  it("keeps every untouched byte: odd markers, emphasis styles and wide gaps", () => {
    const base = "Intro with __bold__ and *it*.\n\n\n\n*   loose item\n*   another\n\nTail.\n";
    const theirs = base.replace("Tail.", "Tail, changed.");
    const ours = base.replace("Intro with __bold__ and *it*.", "Intro with __bold__ and *it*, edited.");
    const merged = merge(base, theirs, ours);
    expect(merged).toBe("Intro with __bold__ and *it*, edited.\n\n\n\n*   loose item\n*   another\n\nTail, changed.\n");
  });

  it("keeps CRLF line endings", () => {
    const base = "One\r\n\r\nTwo\r\n\r\nThree\r\n";
    const theirs = "One\r\n\r\nTwo, theirs\r\n\r\nThree\r\n";
    const ours = "One, ours\r\n\r\nTwo\r\n\r\nThree\r\n";
    expect(merge(base, theirs, ours)).toBe("One, ours\r\n\r\nTwo, theirs\r\n\r\nThree\r\n");
  });

  it("takes their front matter on a whole page, with the room's edits below", () => {
    const base = "---\ntitle: Brief\n---\n\nFirst.\n\nSecond.\n";
    const theirs = "---\ntitle: Launch brief\n---\n\nFirst.\n\nSecond.\n";
    const ours = "---\ntitle: Brief\n---\n\nFirst, edited.\n\nSecond.\n";
    expect(merge(base, theirs, ours)).toBe("---\ntitle: Launch brief\n---\n\nFirst, edited.\n\nSecond.\n");
  });

  it("merges a task's description, and the front matter comes from their version", () => {
    const base = "---\nid: MKT-12\nstatus: todo\n---\n\nDraft the launch emails.\n\nThree of them.\n";
    const theirs = "---\nid: MKT-12\nstatus: doing\n---\n\nDraft the launch emails.\n\nThree of them.\n";
    // A property change outside: only the front matter moved, so the description stays the room's.
    const merged = merge("Draft the launch emails.\n\nThree of them.", "Draft the launch emails.\n\nThree of them.", "Draft the launch emails, today.\n\nThree of them.");
    expect(withDescription(theirs, merged)).toBe("---\nid: MKT-12\nstatus: doing\n---\n\nDraft the launch emails, today.\n\nThree of them.\n");
    expect(base).not.toBe(theirs);
  });

  it("handles an emptied page", () => {
    expect(merge("One.\n", "\n", "One.\n")).toBe("\n");
    expect(merge("One.\n\nTwo.\n", "Two.\n", "One.\n\nTwo, ours.\n")).toBe("Two, ours.\n");
  });
});
