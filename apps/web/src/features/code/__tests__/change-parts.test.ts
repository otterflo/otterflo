import { describe, expect, it } from "vitest";
import { TURN_FILES } from "@/features/github/changes/fixtures";
import { aboutInput } from "@/features/chats/box-about";
import { commentName, lineWords, partInput, partLabel, partNote, samePart, textAt, type ChangePart } from "../change-parts";

const file: ChangePart = { kind: "file", path: "src/customers/customer list.tsx" };
const line: ChangePart = { kind: "line", anchor: { path: "src/customers/customer-list.tsx", side: "RIGHT", line: 20, startSide: "RIGHT", startLine: 14 }, text: "const a = 1;\nconst b = 2;" };

describe("what can be pointed at", () => {
  it("is named as people would say it", () => {
    expect(partLabel(file)).toBe("customer list.tsx");
    expect(partLabel(line)).toBe("customer-list.tsx, lines 14 to 20");
    expect(partLabel({ kind: "check", id: "run-1", name: "build" })).toBe("build");
    expect(lineWords({ line: 14 })).toBe("line 14");
    // Drawn from the last line up to the first.
    expect(lineWords({ line: 14, startLine: 20 })).toBe("lines 14 to 20");
    expect(commentName("Drew Ellis")).toBe("Drew's comment");
    expect(commentName("James Hall")).toBe("James' comment");
  });

  it("goes out with its place, and never a path as an id: a space there is refused", () => {
    expect(partInput(file)).toEqual({ kind: "file", label: "customer list.tsx", in: { label: "src/customers" } });
    expect(partInput({ kind: "file", path: "README.md" })).toEqual({ kind: "file", label: "README.md" });
    expect(partInput(line)).toEqual({ kind: "line", label: "Lines 14 to 20", in: { label: "src/customers/customer-list.tsx" }, place: "lines 14 to 20", text: "const a = 1;\nconst b = 2;" });
    expect(partInput({ ...line, anchor: { path: "a.ts", side: "LEFT", line: 3 }, text: "" } as ChangePart)).toEqual({ kind: "line", label: "Line 3, as it was before", in: { label: "a.ts" }, place: "line 3" });
    for (const part of [file, line, { kind: "check", id: "status-2", name: "ci / e2e tests" }, { kind: "comment", id: "PRRT_39", name: "Drew's comment", text: "Shorter?" }] as ChangePart[]) {
      expect(aboutInput({ kind: "pull", id: "m/1", parts: [partInput(part)] }, ["about"]).about?.parts).toEqual([partInput(part)]);
    }
  });

  it("is written into a task's comment, which people read too", () => {
    expect(partNote(null, "  Make the first page bigger.\n")).toBe("Make the first page bigger.");
    expect(partNote(file, "Split this.")).toBe("On `src/customers/customer list.tsx`:\n\nSplit this.");
    expect(partNote(line, "Why 50?")).toBe("On `src/customers/customer-list.tsx`, lines 14 to 20:\n\nWhy 50?");
    expect(partNote({ ...line, anchor: { path: "a.ts", side: "LEFT", line: 3 } } as ChangePart, "Keep this.")).toBe("On `a.ts`, line 3, as it was before:\n\nKeep this.");
    expect(partNote({ kind: "check", id: "1", name: "e2e" }, "It fails on my Mac too.")).toBe('On the check "e2e":\n\nIt fails on my Mac too.');
    expect(partNote({ kind: "comment", id: "1", name: "Drew's comment", text: "Shorter?\n\nI think so." }, "Do that.")).toBe('On Drew\'s comment, "Shorter? I think so.":\n\nDo that.');
    // The API takes 4,000 characters.
    expect(partNote(file, "x".repeat(5_000))).toHaveLength(4_000);
  });

  it("is the same thing however it was drawn", () => {
    expect(samePart(line, { ...line, anchor: { path: "src/customers/customer-list.tsx", side: "RIGHT", line: 14, startSide: "RIGHT", startLine: 20 }, text: "" } as ChangePart)).toBe(true);
    expect(samePart(line, file)).toBe(false);
    expect(samePart(null, file)).toBe(false);
    expect(samePart(null, null)).toBe(true);
  });

  it("takes the words of its lines, also of ones that were taken out", () => {
    const [rate] = TURN_FILES;
    const all = rate!.hunks[0]!.lines;
    const added = all.filter((one) => one.kind === "add");
    const removed = all.find((one) => one.kind === "del")!;
    expect(textAt(rate!, { path: rate!.path, side: "RIGHT", line: added[1]!.newLine!, startSide: "RIGHT", startLine: added[0]!.newLine! })).toBe(`${added[0]!.text}\n${added[1]!.text}`);
    expect(textAt(rate!, { path: rate!.path, side: "LEFT", line: removed.oldLine! })).toBe(removed.text);
    expect(textAt(rate!, { path: rate!.path, side: "RIGHT", line: 9_999 })).toBe("");
  });
});
