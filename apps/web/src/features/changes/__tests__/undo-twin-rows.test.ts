import { describe, expect, it } from "vitest";
import { parseDelimited } from "@/features/files/delimited";
import { undoPlan, wantedTexts, type Change, type FileNow, type FileVersion, type UndoPlan } from "../undo-plan";
import { dice, type Dice } from "./random-edits";

/*
 * Undo in sheets, JSON and artboards where rows say the same: the agent wrote a row once more, and
 * someone went on with either of the two. Every row has a number here that Undo doesn't know.
 */

const RUNS = Number(import.meta.env.VITE_UNDO_RUNS ?? 1500);

interface Row {
  id: string;
  cells: string[];
}
interface Table {
  columns: string[];
  rows: Row[];
}

const WORDS = [["Acme", "Umbrella", "Globex", "Smith, Lee"], ["open", "won", "lost", ""], ["Sam", "Dana", "Riley"]];

const by = (name: string, agent: FileVersion["createdBy"]["agent"] = null) => ({ userId: `u_${name}`, name, agent, device: null, runId: agent && "run-1" });
const AUTHORS = [by("Alex Morgan"), by("Alex Morgan", { id: "otterflo", name: "Otterflo" }), by("Sam Taylor")];

let ids = 0;
const newId = () => (++ids).toString(36).padStart(5, "0");
const newRow = (roll: Dice): Row => ({ id: newId(), cells: WORDS.map((words) => roll.pick(words)) });
const withRegion = ({ id, cells }: Row, region: string): Row => ({ id, cells: [cells[0]!, region, ...cells.slice(1)] });

const EDITS = ["set", "set", "add", "again", "drop"] as const;
/** What the change did: rows once more. In an artboard, where each layer has an id, anything. */
const DOUBLES = ["again"] as const;
function edited({ columns, rows }: Table, roll: Dice, kinds: ReadonlyArray<(typeof EDITS)[number] | "sort" | "column">): Table {
  const next = { columns: [...columns], rows: rows.map(({ id, cells }) => ({ id, cells: [...cells] })) };
  for (let edits = 1 + roll.number(2); edits > 0; edits--) {
    const at = roll.number(next.rows.length);
    const what = roll.pick(kinds);
    if (what === "add") next.rows.splice(at, 0, next.columns.length === 4 ? withRegion(newRow(roll), "North") : newRow(roll));
    else if (what === "again") next.rows.splice(at + 1, 0, { id: newId(), cells: [...next.rows[at]!.cells] });
    else if (what === "drop" && next.rows.length > 2) next.rows.splice(at, 1);
    else if (what === "set") {
      const column = roll.number(3);
      next.rows[at]!.cells[next.columns.indexOf(["Name", "Status", "Owner"][column]!)] = roll.pick(WORDS[column]!);
    } else if (what === "sort") next.rows.sort((a, b) => (a.cells[0]! < b.cells[0]! ? -1 : a.cells[0]! > b.cells[0]! ? 1 : 0));
    else if (what === "column" && next.columns.length === 3) {
      next.columns.splice(1, 0, "Region");
      next.rows = next.rows.map((row) => withRegion(row, roll.pick(["North", "South"])));
    }
  }
  return next;
}

const quoted = (cell: string) => (cell.includes(",") ? `"${cell}"` : cell);
const KINDS = {
  "in a sheet": {
    path: "/Sales/pipeline.csv",
    change: DOUBLES,
    later: [...EDITS, "sort", "column"] as const,
    write: ({ columns, rows }: Table) => [columns, ...rows.map(({ cells }) => cells)].map((cells) => `${cells.map(quoted).join(",")}\n`).join(""),
    read: (text: string) => parseDelimited(text).slice(1).map((cells) => cells.join("|")),
  },
  "in JSON": {
    path: "/Design/deals.json",
    change: DOUBLES,
    later: EDITS,
    write: ({ columns, rows }: Table) => `${JSON.stringify(rows.map(({ cells }) => Object.fromEntries(cells.map((cell, at) => [columns[at], cell]))), null, 2)}\n`,
    read: (text: string) => (JSON.parse(text) as Array<Record<string, string>>).map((each) => Object.values(each).join("|")),
  },
  "in an artboard": {
    path: "/Marketing/Launch posts/artboards/Hero.html",
    change: EDITS,
    later: EDITS,
    write: ({ rows }: Table) => `<div data-artboard data-oid="hero0001" data-name="Hero" data-preset="square" data-x="0" data-y="0" style="width: 400px">\n${rows.map(({ id, cells }) => `  <div data-oid="x${id}" style="color: red">\n${cells.map((cell, at) => `    <p data-oid="${id}${at}" style="color: navy">${cell || "None"}</p>\n`).join("")}  </div>\n`).join("")}</div>\n`,
    read: (text: string) => [...text.matchAll(/<div data-oid="\w+" style="color: red">([\s\S]*?)<\/div>/g)].map((box) => [...box[1]!.matchAll(/>([^<]*)<\/p>/g)].map((cell) => (cell[1] === "None" ? "" : cell[1])).join("|")),
  },
};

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

function problemsOf(seed: number, { path, write, read, change: kinds, later }: (typeof KINDS)[keyof typeof KINDS]): string[] | null {
  const roll = dice(seed);
  const before: Table = { columns: ["Name", "Status", "Owner"], rows: Array.from({ length: 3 + roll.number(5) }, () => newRow(roll)) };
  const after = edited(before, roll, kinds);
  const now = edited(after, roll, later);
  const saves = [before, after, now].map(write);
  if (new Set(saves).size < 3) return null;
  // Someone who writes the change's own rows again can't be told from the change.
  const says = ({ columns, rows }: Table) => new Map(rows.map(({ id, cells }) => [id, cells.filter((_, at) => columns[at] !== "Region").join("|")]));
  const differ = (a: Table, b: Table) => [...says(b)].flatMap(([id, text]) => (says(a).get(id) === text ? [] : [text]));
  const own = new Set([...differ(before, after), ...differ(after, before)]);
  if (differ(after, now).some((text) => own.has(text))) return null;
  // Two that say the same stand right under each other: which of them is whose makes no difference then.
  const isOneRun = (table: Table, text: string) => [...says(table).values()].filter((each, at, all) => each === text && all[at - 1] !== text).length <= 1;
  if ([...own].some((text) => !isOneRun(before, text) || !isOneRun(after, text))) return null;
  const change: Change = { nodeId: "n1", path, kind: "changed", from: 1, to: 2 };
  const plan = planOf(change, path, saves);
  const cell = (table: Table, id: string, column: string) => table.rows.find((row) => row.id === id)?.cells[table.columns.indexOf(column)];
  const wanted = [
    ...now.rows.filter(({ id }) => before.rows.some((row) => row.id === id) || !after.rows.some((row) => row.id === id)).map(({ id }) =>
      now.columns.map((column) => {
        const [was, set, is] = [cell(before, id, column), cell(after, id, column), cell(now, id, column)];
        return was !== undefined && was !== set && is === set ? was : is!;
      }).join("|")),
    ...before.rows.filter(({ id }) => !after.rows.some((row) => row.id === id)).map(({ cells }) => (now.columns.length === 4 ? [cells[0], "", ...cells.slice(1)] : cells).join("|")),
  ].sort();
  const problems: string[] = [];
  if (plan.kind === "merge" || plan.kind === "already gone") {
    const left = read(plan.kind === "merge" ? plan.text : saves[2]!).sort();
    const times = (rows: string[], row: string) => rows.filter((each) => each === row).length;
    const plain = (row: string) => row.replace(/\|(?:North|South)?\|(?=[^|]*\|)/, "|");
    // Of two that said the same either may be the one that is left, as long as what others wrote is.
    for (const row of new Set(wanted)) if (!own.has(now.columns.length === 4 ? plain(row) : row) && times(left, row) < times(wanted, row)) problems.push(`${plan.kind}: lost ${row}`);
    if (left.length < wanted.length) problems.push(`${plan.kind}: ${left.length} rows of ${wanted.length}`);
    if (plan.kind === "merge" && left.length > Math.max(wanted.length, now.rows.length)) problems.push(`${left.length} rows, not ${wanted.length}`);
    if (plan.kind === "merge" && planOf(change, path, [...saves, plan.text]).kind === "merge") problems.push("a second Undo takes out more");
  }
  return problems.length === 0 ? [] : [`seed ${seed}: ${problems.join(", ")}`, ...saves, plan.kind === "merge" ? plan.text : plan.kind];
}

describe("Undo where rows say the same", { timeout: 60_000 + RUNS * 20 }, () => {
  it.each(Object.entries(KINDS))("keeps what others wrote %s", (_, kind) => {
    const played = Array.from({ length: RUNS }, (_, index) => problemsOf(index + 1, kind)).filter((each) => each !== null);
    expect(played.length).toBeGreaterThan(RUNS / 4);
    expect(played.filter((each) => each.length > 0).sort((a, b) => a.join().length - b.join().length).slice(0, 3).map((each) => each.join("~~\n"))).toEqual([]);
  });
});
