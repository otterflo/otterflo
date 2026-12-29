import { parseArtboard, type ParsedNode } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import { parseDelimited } from "@/features/files/delimited";
import { tally } from "../merge-units";
import { stretchesOf, undoPlan, type Change, type FileNow, type FileVersion, type UndoPlan } from "../undo-plan";
import { artboards, code, countWords as count, dice, json, pages, randomChange, randomSaves, sheets, tasks, type JsonState, type Layer, type PageState, type Save, type SheetState, type Subject } from "./random-edits";

/*
 * Two people and an agent keep writing in one file; one of their changes, picked at random, is
 * undone. Everything written later must still be there, the change must be gone, and nothing may
 * stand there twice. The same numbers on every run, so a failure comes back with its seed.
 */

const RUNS = Number(import.meta.env.VITE_UNDO_RUNS ?? 3000);
/** Other numbers to try, now and then: `VITE_UNDO_FIRST=10001 VITE_UNDO_RUNS=25000`. */
const FIRST = Number(import.meta.env.VITE_UNDO_FIRST ?? 1);

const people: Array<FileVersion["createdBy"]> = [
  { userId: "u_alex", name: "Alex Morgan", agent: null, device: null, runId: null },
  { userId: "u_sam", name: "Sam Taylor", agent: null, device: null, runId: null },
  { userId: "u_alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" }, device: null, runId: "run-1" },
  { userId: "u_alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" }, device: null, runId: "run-2" },
];

function nowOf(path: string, list: ReadonlyArray<Pick<Save<unknown>, "by" | "text">>): FileNow {
  return {
    place: { parentId: "folder", name: path.slice(path.lastIndexOf("/") + 1), path },
    versions: list.map(({ by, text }, index) => ({ version: index + 1, contentHash: `hash:${text}`, createdBy: by })).reverse(),
    texts: new Map(list.map(({ text }, index) => [index + 1, text])),
    bringsBack: true,
  };
}

const wordsOf = (text: string) => text.match(/\bw\d+/g) ?? [];

interface Undone<State> {
  list: Save<State>[];
  change: Change;
  /** The change's stretches, as the states around them. */
  stretches: Array<{ before: Save<State>; after: Save<State> }>;
  now: Save<State>;
  plan: UndoPlan;
}

/** The pieces of a file that count as one: its lines, unless a kind of file has bigger ones. */
type Pieces<State> = (save: Save<State>) => string[];
const lines: Pieces<unknown> = ({ text }) => text.split(/\r?\n/);

/**
 * What happened to every word, whatever the kind of file. Returns the text left, or null when
 * nothing would be written. `lost` says which of the change's own words can't come back.
 */
function checkWords<State>({ list, change, stretches, now, plan }: Undone<State>, lost: (word: string) => boolean, pieces: Pieces<State>): string | null {
  const has = count(now.text);
  /** How much more often a word stood there because of the change. */
  const net = new Map<string, number>();
  for (const { before, after } of stretches) {
    for (const [word, times] of count(after.text)) net.set(word, (net.get(word) ?? 0) + times);
    for (const [word, times] of count(before.text)) net.set(word, (net.get(word) ?? 0) - times);
  }
  /** How often it stood there before the change. */
  const most = (word: string) => Math.max(...stretches.map(({ before }) => count(before.text).get(word) ?? 0));
  const often = (save: Save<State>, piece: string) => pieces(save).filter((other) => other === piece).length;
  /** The saves after the change had written a word, also between two of its turns, each with the one before it. */
  const steps = (word: string) => {
    const wrote = stretches.find(({ before, after }) => (count(after.text).get(word) ?? 0) > (count(before.text).get(word) ?? 0));
    const first = wrote ? list.indexOf(wrote.after) : change.to! - 1;
    return list.slice(first + 1).map((save, at) => [list[first + at]!, save] as const);
  };
  /** Someone wrote it down once more after that, so what is there may be theirs. */
  const writtenAgain = (word: string) => steps(word).some(([was, is]) => (count(is.text).get(word) ?? 0) > (count(was.text).get(word) ?? 0));
  /** Someone wrote down a whole piece again that was there before the change. It has the word, and it isn't the change's. */
  const oldOneIsBack = (word: string) =>
    steps(word).some(([was, is]) => stretches.some(({ before }) => pieces(before).some((piece) => (wordsOf(piece) as string[]).includes(word) && often(is, piece) > often(was, piece))));
  /** The piece the change took out with it had come back since, whole, and the word stayed: what has it now was made from it. */
  const cameBack = (word: string) => {
    const later = list.slice(change.to!);
    const stayedFrom = later.findLastIndex((save) => !count(save.text).has(word)) + 1;
    return stretches.some(({ before, after }) =>
      pieces(before).some((piece) => (wordsOf(piece) as string[]).includes(word) && often(before, piece) > often(after, piece) && later.slice(stayedFrom).some((save) => often(save, piece) > often(after, piece))),
    );
  };

  if (plan.kind === "already gone") {
    for (const [word, times] of net) {
      if (times > 0) expect((has.get(word) ?? 0) <= most(word) || writtenAgain(word) || oldOneIsBack(word), `${word} is still there`).toBe(true);
      if (times < 0 && !lost(word)) expect(has.get(word) ?? 0, `${word} isn't back`).toBeGreaterThan(0);
    }
    return null;
  }
  if (plan.kind === "overlap") return null;
  const text = plan.kind === "merge" ? plan.text : plan.kind === "put back" ? list[plan.version - 1]!.text : null;
  expect(text, `a plan that writes, not "${plan.kind}"`).not.toBeNull();
  const gets = count(text!);
  for (const word of new Set([...has.keys(), ...gets.keys(), ...net.keys()])) {
    const times = net.get(word) ?? 0;
    const [then, left] = [has.get(word) ?? 0, gets.get(word) ?? 0];
    // Someone may have written a word down a second time: then twice is how it was. Only when it
    // was the old words that came back do the change's own go, and one is left.
    if (times === 0) expect(left === then || (left > 0 && left < then && cameBack(word)), `${word} was not the change's: ${left}, not ${then}`).toBe(true);
    else if (times < 0) {
      if (!lost(word)) expect(left, `${word} comes back`).toBeGreaterThan(0);
      // In a new piece someone wrote with some of the same words, they stay.
      expect(left, `${word} comes back once`).toBeLessThanOrEqual(Math.max(cameBack(word) ? then : then - times, most(word)));
    } else if (!writtenAgain(word)) expect(left, `${word} goes with the change`).toBeLessThanOrEqual(Math.max(most(word), then - times));
    else expect(left, `${word} stands there twice`).toBeLessThanOrEqual(then);
  }
  return text;
}

/** Undo, put it back, undo again; and undoing what is undone already. */
function checkAgain<State>(path: string, { list, change }: Undone<State>, text: string) {
  const me = people[1]!;
  const undone = [...list, { by: me, text }];
  expect(undoPlan(change, nowOf(path, undone)).kind, "undone once, it is gone").toBe("already gone");
  const back: Change = { nodeId: "n1", path, kind: "changed", from: list.length, to: list.length + 1 };
  expect(undoPlan(back, nowOf(path, undone)), "put it back").toMatchObject({ kind: "put back", version: list.length });
  const again = undoPlan(change, nowOf(path, [...undone, { by: me, text: list[list.length - 1]!.text }]));
  expect(again.kind === "merge" ? again.text : again.kind === "put back" ? list[again.version - 1]!.text : again.kind, "undo again").toBe(text);
}

/** Words the change didn't touch stand in the order they had, unless the change moved things. */
function checkOrder<State>({ stretches, now }: Undone<State>, text: string) {
  const isMoved = (pattern: RegExp) => {
    const all = (text: string): string[] => text.match(pattern) ?? [];
    /** What both have as often, in the order of the first. */
    const shared = (a: string, b: string) => {
      const [had, has] = [tally(all(a)), tally(all(b))];
      return all(a).filter((each) => had.get(each) === has.get(each)).join("\n");
    };
    return stretches.some(({ before, after }) => shared(before.text, after.text) !== shared(after.text, before.text));
  };
  if (isMoved(/\w+/g) || isMoved(/[^\r\n]*\w[^\r\n]*/g)) return;
  const counts = stretches.map(({ before, after }) => [count(before.text), count(after.text)] as const);
  const isTouched = (word: string) => counts.some(([had, wrote]) => had.get(word) !== wrote.get(word));
  const inBoth = (a: string, b: string) => {
    const [here, there] = [count(a), count(b)];
    return wordsOf(a).filter((word) => here.get(word) === 1 && there.get(word) === 1 && !isTouched(word));
  };
  expect(inBoth(text, now.text)).toEqual(inBoth(now.text, text));
}

interface Checks<State> {
  pieces?: Pieces<State>;
  /** Whether a word the change took out can't come back: others deleted the row or the column it was in. */
  lost?: (undone: Undone<State>, word: string) => boolean;
  check?: (undone: Undone<State>, text: string) => void;
}

function play<State>(path: string, subject: Subject<State>, seed: number, { pieces = lines, lost, check }: Checks<State>): UndoPlan["kind"] {
  const roll = dice(seed);
  const list = randomSaves(subject, people, roll);
  if (list.length < 2) return "can't";
  const change = randomChange("n1", path, list, roll);
  const now = nowOf(path, list);
  const stretches = stretchesOf(change, now.versions).map(({ from, to }) => ({ before: list[from - 1]!, after: list[to - 1]! }));
  const undone: Undone<State> = { list, change, stretches, now: list[list.length - 1]!, plan: undoPlan(change, now) };
  try {
    const text = checkWords(undone, (word) => lost?.(undone, word) ?? false, pieces);
    if (text !== null) {
      checkAgain(path, undone, text);
      check?.(undone, text);
    }
  } catch (error) {
    const shown = [`seed ${seed}, change ${change.from} to ${change.to} by ${list[change.to! - 1]!.by.runId ?? list[change.to! - 1]!.by.name}`];
    list.forEach((save, index) => shown.push(`--- ${index + 1}, ${save.by.runId ?? save.by.name}`, save.text));
    shown.push(`=== ${undone.plan.kind}`, undone.plan.kind === "merge" ? undone.plan.text : "");
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n\n${shown.join("\n")}`);
  }
  return undone.plan.kind;
}

function playAll<State>(path: string, subject: Subject<State>, checks: Checks<State>) {
  const plans: Record<string, number> = {};
  const failures: string[] = [];
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    try {
      const kind = play(path, subject, seed, checks);
      plans[kind] = (plans[kind] ?? 0) + 1;
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (import.meta.env.VITE_SHOW_PLANS) console.log(path, plans);
  // The shortest one says the most.
  failures.sort((a, b) => a.length - b.length);
  if (import.meta.env.VITE_SHOW_PLANS) console.log(failures.slice(1).join("\n\n"));
  expect(failures.length, `${failures.length} of ${RUNS} runs:\n${failures[0]}`).toBe(0);
  // It has to be of use, too: refusing everything would be safe.
  expect((plans.merge ?? 0) + (plans["put back"] ?? 0)).toBeGreaterThan(RUNS / 2);
}

describe("undoing one of many changes loses nothing and doubles nothing", { timeout: 120_000 }, () => {
  it("on a page", () => {
    const blocks: Pieces<PageState> = ({ state }) => state.blocks.flatMap(({ kind, lines: own }) => (kind === "list" || kind === "table" ? own : [own.join("\n")]));
    playAll<PageState>("/Marketing/launch.md", pages, { pieces: blocks, check: checkOrder });
  });

  it("in a task's file", () => playAll("/Development/tasks/DEV-12 Fix the login page.md", tasks, { check: checkOrder }));

  it("in code", () => playAll("/Development/src/login.ts", code, { check: checkOrder }));

  it("in JSON", () => {
    playAll<JsonState>("/Design/tokens.json", json, { check: ({ stretches, now }, text) => {
      const is = JSON.parse(text) as Record<string, unknown> & { list: JsonState["list"] };
      const values = (state: JsonState) => new Map([...state.names, ...state.list.map(({ id, is: value }): [string, string] => [id, value])]);
      const left = new Map<string, unknown>([...Object.entries(is).filter(([name]) => name !== "list"), ...is.list.map(({ id, is: value }): [string, unknown] => [id, value])]);
      for (const [name, value] of values(now.state)) {
        const set = stretches.filter(({ before, after }) => values(before.state).get(name) !== values(after.state).get(name));
        if (set.length === 0) expect(left.get(name), name).toBe(value);
      }
    } });
  });

  it("in a sheet", () => {
    /** Every cell by its row and its column, whatever they are called; a column's name is a cell without a row. */
    const cellsOf = ({ columns, rows }: SheetState) =>
      new Map<string, string>([...columns.map(({ id, name }) => [` ${id}`, name] as const), ...rows.flatMap((row) => columns.map(({ id }) => [`${row.id} ${id}`, row.cells[id] ?? ""] as const))]);
    /** Whether a row can be told from one version to the next: it says something of the same, or stands beside the same one. Else it is as good as deleted. */
    const isSameRow = (was: SheetState, is: SheetState, id: string) => {
      const [before, after] = [was, is].map(({ rows }) => {
        const place = rows.findIndex((row) => row.id === id);
        return { row: rows[place], previous: rows[place - 1]?.id ?? "", next: rows[place + 1]?.id ?? "" };
      }) as [{ row?: SheetState["rows"][number]; previous: string; next: string }, { row?: SheetState["rows"][number]; previous: string; next: string }];
      if (!before.row || !after.row) return false;
      const [mine, theirs] = [before.row.cells, after.row.cells];
      return Object.keys(mine).some((column) => mine[column] !== "" && mine[column] === theirs[column]) || before.previous === after.previous || before.next === after.next;
    };
    const isFollowed = (states: readonly SheetState[], id: string) => states.every((state, at) => at === 0 || isSameRow(states[at - 1]!, state, id));
    // A cell can't come back into a row or a column that someone deleted since.
    const lost = ({ list, stretches }: Undone<SheetState>, word: string) =>
      stretches.some(({ before, after }) => {
        const later = list.slice(list.indexOf(after)).map((save) => save.state);
        const lastsRow = (id: string) => !after.state.rows.some((row) => row.id === id) || isFollowed(later, id);
        const lastsColumn = (id: string) => !after.state.columns.some((column) => column.id === id) || later.every(({ columns }) => columns.some((column) => column.id === id));
        return before.state.rows.some((row) => before.state.columns.some(({ id }) => (wordsOf(row.cells[id] ?? "") as string[]).includes(word) && !(lastsRow(row.id) && lastsColumn(id))));
      });
    playAll<SheetState>("/Sales/pipeline.csv", sheets, { lost, check: ({ list, stretches, now }, text) => {
      const [head, ...rows] = parseDelimited(text);
      const since = list.slice(list.indexOf(stretches[stretches.length - 1]!.before)).map((save) => save.state);
      const around = stretches.map(({ before, after }) => [cellsOf(before.state), cellsOf(after.state)] as const);
      /** What the change set is back, everything else is as it is now. Undefined where that says nothing: it set the cell twice, or made it, or nobody can tell whose row it is. */
      const wanted = (row: string, column: string, is: string) => {
        const set = around.map(([before, after]) => [before.get(`${row} ${column}`), after.get(`${row} ${column}`)] as const).filter(([before, after]) => before !== after);
        if (set.length === 0) return is;
        return set.length === 1 && set[0]![1] !== undefined && (!row || isFollowed(since, row)) ? set[0]![0] : undefined;
      };
      /** Rows and columns the change made go with it, whatever it wrote in them later. */
      const isMade = (key: "rows" | "columns", id: string) => stretches.some(({ before, after }) => after.state[key].some((each) => each.id === id) && !before.state[key].some((each) => each.id === id));
      const columns = now.state.columns.flatMap(({ id, name }) => {
        const title = isMade("columns", id) ? undefined : wanted("", id, name);
        if (title === undefined) return [];
        expect(head, `the column ${id}`).toContain(title);
        return [{ id, place: head!.indexOf(title) }];
      });
      const byName = new Map(rows.map((row) => [row[0], row]));
      const first = now.state.columns[0]!.id;
      for (const row of now.state.rows) {
        const name = isMade("rows", row.id) ? undefined : wanted(row.id, first, row.cells[first]!);
        if (name === undefined) continue;
        expect(byName.has(name), `the row ${name}`).toBe(true);
        for (const { id, place } of columns) {
          const value = wanted(row.id, id, row.cells[id] ?? "");
          if (value !== undefined) expect(byName.get(name)![place] ?? "", `${name}, ${id}`).toBe(value);
        }
      }
    } });
  });

  it("in an artboard", () => {
    playAll<Layer>("/Marketing/Launch posts/artboards/Hero.html", artboards, { check: ({ stretches, now }, text) => {
      const layers = (html: string) => {
        const found = new Map<string, { is: string; parent: string | null }>();
        const walk = (node: ParsedNode, parent: string | null) => {
          const words = node.children.flatMap((child) => (child.type === "text" ? [child.text.trim()] : [])).join("");
          found.set(node.oid, { is: JSON.stringify([node.styles, words]), parent });
          for (const child of node.children) if (child.type === "element") walk(child, node.oid);
        };
        walk(parseArtboard(html).root, null);
        return found;
      };
      const left = layers(text);
      expect([...text.matchAll(/data-oid="(\w+)"/g)].map((match) => match[1])).toHaveLength(left.size);
      const around = stretches.map(({ before, after }) => [layers(before.text), layers(after.text)] as const);
      for (const [id, layer] of layers(now.text)) {
        const was = around.filter(([before, after]) => JSON.stringify(before.get(id)) !== JSON.stringify(after.get(id)));
        if (was.length === 0) expect(left.get(id), id).toEqual(layer);
      }
    } });
  });
});
