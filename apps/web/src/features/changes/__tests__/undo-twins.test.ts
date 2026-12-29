import { describe, expect, it } from "vitest";
import { undoPlan, wantedTexts, type Change, type FileNow, type FileVersion, type UndoPlan } from "../undo-plan";
import { dice, type Dice } from "./random-edits";

/*
 * Undo in texts where lines say the same: two "TBD", a rule, a bracket. Every line has a number
 * here, so the test knows which of two is whose, and Undo doesn't. It may refuse; it may not take
 * out a line someone else wrote, nor call a change gone that is still there.
 */

const RUNS = Number(import.meta.env.VITE_UNDO_RUNS ?? 1500);

interface Line {
  id: number;
  text: string;
}

const PAGE_LINES = ["TBD", "Thanks!", "Call Acme on Monday.", "- [ ] Call Acme", "- TBD", "- Pricing", "## Goals", "## Risks", "We launch on Friday.", "We launch on Thursday.", "---"];
const CODE_LINES = ["}", "  return null;", "  return x;", "function load(x) {", "function save(x) {", "  const a = 1;", "  log(a);", "// TODO", "  if (!x) return null;"];

const oneByOne = (lines: Line[]) => lines.map(({ text }) => `${text}\n`).join("");
const inBlocks = (lines: Line[]) => lines.map(({ text }, at) => text + (at < lines.length - 1 && text.startsWith("- ") && lines[at + 1]!.text.startsWith("- ") ? "\n" : "\n\n")).join("").trimEnd() + "\n";

const by = (name: string, agent: FileVersion["createdBy"]["agent"] = null) => ({ userId: `u_${name}`, name, agent, device: null, runId: agent && "run-1" });
const AUTHORS = [by("Alex Morgan"), by("Alex Morgan", { id: "otterflo", name: "Otterflo" }), by("Sam Taylor")];

let ids = 0;
function edited(lines: Line[], words: string[], roll: Dice): Line[] {
  const next = [...lines];
  for (let edits = 1 + roll.number(3); edits > 0; edits--) {
    const [at, line] = [roll.number(next.length), { id: ++ids, text: roll.pick(words) }];
    const what = roll.pick(["add", "again", "drop", "reword"] as const);
    if (what === "add") next.splice(at, 0, line);
    // Now and then the line above once more.
    else if (what === "again") next.splice(at + 1, 0, { id: ++ids, text: next[at]!.text });
    else if (next.length > 1) next.splice(at, 1, ...(what === "reword" ? [line] : []));
  }
  return next;
}

/** The plan, with the texts read as the app reads them: more only when it asks. */
function planOf(change: Change, path: string, saves: string[]): UndoPlan {
  const versions = saves.map((text, at) => ({ version: at + 1, contentHash: text, createdBy: AUTHORS[at] ?? AUTHORS[0]! })).reverse();
  const texts = new Map<number, string>();
  const now: FileNow = { place: { parentId: "folder", name: path.split("/").pop()!, path }, versions, texts, bringsBack: true };
  const read = (wanted: number[]) => wanted.forEach((version) => texts.set(version, saves[version - 1]!));
  read(wantedTexts(change, now));
  let plan = undoPlan(change, now);
  for (let looks = 0; looks < 4 && plan.kind === "overlap" && plan.look; looks++) {
    read(plan.look);
    plan = undoPlan(change, now);
  }
  return plan;
}

/** Whether all lines with these words stand right under each other: which of them is whose makes no difference then. */
const isOneRun = (lines: Line[], text: string) => lines.filter((line, at) => line.text === text && lines[at - 1]?.text !== text).length <= 1;
const times = (texts: string[], text: string) => texts.filter((each) => each === text).length;

function problemsOf(seed: number, path: string, words: string[], write: (lines: Line[]) => string): string[] | null {
  const roll = dice(seed);
  const before = Array.from({ length: 4 + roll.number(6) }, () => ({ id: ++ids, text: roll.pick(words) }));
  const after = edited(before, words, roll);
  const now = edited(after, words, roll);
  const saves = [before, after, now].map(write);
  const made = after.filter((line) => !before.includes(line));
  const took = before.filter((line) => !after.includes(line));
  const theirs = now.filter((line) => !after.includes(line));
  // Someone who writes the change's own words again can't be told from the change.
  if (new Set(saves).size < 3 || theirs.some(({ text }) => [...made, ...took].some((line) => line.text === text))) return null;
  if ([...made, ...took].some(({ text }) => !isOneRun(before, text) || !isOneRun(after, text))) return null;
  const change: Change = { nodeId: "n1", path, kind: "changed", from: 1, to: 2 };
  const plan = planOf(change, path, saves);
  const problems: string[] = [];
  if (plan.kind === "already gone") {
    // What it wrote where the same had stood before changed nothing.
    for (const { text } of made) if (now.some((line) => made.includes(line) && line.text === text) && times(now.map((line) => line.text), text) > times(before.map((line) => line.text), text)) problems.push(`still there: ${text}`);
  } else if (plan.kind === "merge") {
    const left = plan.text.split("\n").filter(Boolean);
    const others = now.filter((line) => !made.includes(line)).map(({ text }) => text);
    for (const text of new Set(others)) if (times(left, text) < times(others, text)) problems.push(`lost: ${text}`);
    const [most, old] = [[...others, ...took.map(({ text }) => text)], before.map(({ text }) => text)];
    for (const text of new Set(left)) if (times(left, text) > Math.max(times(most, text), times(old, text))) problems.push(`too often: ${text}`);
    const again = planOf(change, path, [...saves, plan.text]);
    if (again.kind !== "already gone") problems.push(`a second Undo says ${again.kind}`);
  }
  return problems.length === 0 ? [] : [`seed ${seed}: ${problems.join(", ")}`, ...saves, plan.kind === "merge" ? plan.text : plan.kind];
}

describe("Undo where lines say the same", { timeout: 60_000 + RUNS * 10 }, () => {
  it.each([
    ["on a page", "/Marketing/launch.md", PAGE_LINES, inBlocks],
    ["in a plain text", "/Marketing/notes.txt", PAGE_LINES, oneByOne],
    ["in code", "/Development/src/login.ts", CODE_LINES, oneByOne],
  ] as const)("keeps what others wrote, and is never gone too early, %s", (_, path, words, write) => {
    const played = Array.from({ length: RUNS }, (_, index) => problemsOf(index + 1, path, [...words], write)).filter((each) => each !== null);
    expect(played.length).toBeGreaterThan(RUNS / 10);
    expect(played.filter((each) => each.length > 0).sort((a, b) => a.join().length - b.join().length).slice(0, 3).map((each) => each.join("\n~~\n"))).toEqual([]);
  });
});
