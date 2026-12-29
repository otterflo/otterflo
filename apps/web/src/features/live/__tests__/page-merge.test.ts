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

  describe("in a paragraph somebody is writing in", () => {
    const page = (...paragraphs: string[]) => ["# Plan", ...paragraphs, "Three."].join("\n\n") + "\n";
    const said = " We tell Dana first, on Monday, and the price";

    it("keeps what they write behind an agent's change", () => {
      expect(merge(page("Two."), page("Two, checked by the agent."), page(`Two.${said}`))).toBe(page(`Two, checked by the agent.${said}`));
    });

    it("keeps it when somebody takes an earlier change out", () => {
      const before = "Two. The offer goes out in March.";
      expect(merge(page(before), page("Two."), page(before + said))).toBe(page(`Two.${said}`));
    });

    it("keeps it behind a paragraph that was written anew", () => {
      const merged = merge(page("The offer goes out in March."), page("Customers hear about new prices by email."), page(`The offer goes out in March.${said}`));
      expect(merged).toBe(page(`Customers hear about new prices by email.${said}`));
    });

    it("keeps a sentence written in the middle of what they wrote anew, and leaves a correction there to them", () => {
      const base = "The offer goes out in March to everyone.";
      const theirs = "Customers hear about new prices by email.";
      expect(merge(page(base), page(theirs), page("The offer goes out, once Dana has seen it, in March to everyone."))).toContain("by email, once Dana has seen it");
      expect(merge(page(base), page(theirs), page("The offer goes out in April to everyone."))).toBe(page(theirs));
    });

    it("keeps both sentences written at the same place, theirs first", () => {
      expect(merge(page("Two."), page("Two. The agent checked it."), page(`Two.${said}`))).toBe(page(`Two. The agent checked it.${said}`));
      expect(merge(page("Two."), page("Two. The agent checked it."), page("Two. The agent checked it. And I did too, twice, today."))).toBe(page("Two. The agent checked it. And I did too, twice, today."));
    });

    it("keeps the paragraph when they delete it meanwhile", () => {
      expect(merge(page("Two."), page(), page(`Two.${said}`))).toBe(page(`Two.${said}`));
    });

    it("stays in its paragraph when one is put above it", () => {
      const merged = merge(page("The offer goes out in March."), page("A new start.", "The offer goes out in April."), page(`The offer goes out in March.${said}`));
      expect(merged).toBe(page("A new start.", `The offer goes out in April.${said}`));
    });

    it("works in writing without spaces between the words", () => {
      expect(merge(page("価格は四十です。"), page("価格は五十です。"), page("価格は四十です。月曜日に最初にダナに伝えます"))).toBe(page("価格は五十です。月曜日に最初にダナに伝えます"));
    });

    it("never drops a sentence, whatever they change around it", () => {
      let seed = 7;
      const random = (below: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % below;
      const vocabulary = "offer price March email customer list team first Monday forty new old plan week call note".split(" ");
      const words = (count: number) => Array.from({ length: count }, () => vocabulary[random(vocabulary.length)]!);
      const paragraph = () => `${words(4 + random(9)).join(" ")}.`;
      const change = (text: string) => {
        const parts = text.split(" ");
        parts.splice(random(parts.length), random(4), ...words(random(4)));
        return parts.join(" ") || "Nothing.";
      };
      const written = "Dana wants to hear about this before anybody";
      for (let round = 0; round < 400; round++) {
        const before = Array.from({ length: 1 + random(4) }, paragraph);
        const theirs = before.flatMap((text) => [[], [text], [change(text)], [change(text)], [paragraph(), change(text)], [paragraph()]][random(6)]!);
        const at = random(before.length);
        const ours = before.map((text, index) => {
          if (index !== at) return text;
          const parts = text.split(" ");
          parts.splice(random(parts.length + 1), 0, written);
          return parts.join(" ");
        });
        expect(merge(page(...before), page(...theirs), page(...ours))).toContain(written);
      }
    });

    it("keeps a list a list, code code and a table a table", () => {
      expect(merge(page("- One\n- Two"), page("- One, checked\n- Two"), page("- One\n- Two\n- We tell Dana first"))).toBe(page("- One, checked\n- Two\n- We tell Dana first"));
      const code = (...lines: string[]) => page(["```js", ...lines, "```"].join("\n"));
      expect(merge(code("a();", "b();"), code("a(1);", "b();"), code("a();", "b();", "c(d);"))).toBe(code("a(1);", "b();", "c(d);"));
      const table = (...rows: string[]) => page(["| A | B |", "| --- | --- |", ...rows].join("\n"));
      expect(merge(table("| 1 | 2 |"), table("| 1 | 3 |"), table("| 1 | 2 |", "| 4 | 5 |"))).toBe(table("| 1 | 3 |", "| 4 | 5 |"));
    });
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
