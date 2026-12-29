import type { Change } from "../change";
import type { Author } from "../undo-plan";

/*
 * Random edits for the tests of Undo: files several people and an agent keep changing. Every edit
 * writes words nobody else ever writes ("w12"), so a test can follow each of them through a merge.
 */

/** Numbers that look random and are the same on every run (mulberry32). */
export function dice(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    /** 0 to `below`, not `below` itself. */
    number: (below: number) => Math.floor(next() * below),
    chance: (share: number) => next() < share,
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!,
  };
}
export type Dice = ReturnType<typeof dice>;

/** New words, each only once in a test's file. */
export function wordMaker(after = 0) {
  let count = after;
  return () => `w${++count}`;
}
export type NewWord = () => string;

/** How often each of those words stands in a text. */
export function countWords(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [word] of text.matchAll(/\bw\d+/g)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

/** A kind of file: how it starts, one random edit, and how it is written. */
export interface Subject<State> {
  start: (roll: Dice, word: NewWord) => State;
  /** Changes the state it is given (the caller hands over a copy). */
  edit: (state: State, roll: Dice, word: NewWord, old: readonly State[]) => void;
  write: (state: State) => string;
}

export interface Save<State> {
  by: Author;
  text: string;
  state: State;
}

/** A file's versions, oldest first: up to seven people's turns of one to three edits. */
export function randomSaves<State>(subject: Subject<State>, people: readonly Author[], roll: Dice): Save<State>[] {
  const word = wordMaker();
  let state = subject.start(roll, word);
  let windows = roll.chance(0.15);
  const write = (each: State) => (windows ? subject.write(each).replace(/\n/g, "\r\n") : subject.write(each));
  const list: Save<State>[] = [{ by: people[0]!, text: write(state), state }];
  const turns = 2 + roll.number(6);
  for (let turn = 0; turn < turns; turn++) {
    const next = structuredClone(state);
    for (let edits = 1 + roll.number(3); edits > 0; edits--) subject.edit(next, roll, word, list.map((save) => save.state));
    if (roll.chance(0.03)) windows = !windows;
    const text = write(next);
    // The storage service makes no version when nothing changed.
    if (text === list[list.length - 1]!.text) continue;
    state = next;
    list.push({ by: roll.pick(people), text, state });
  }
  return list;
}

/** One of the changes: one save, or everything one run did, with others in between. */
export function randomChange(nodeId: string, path: string, list: ReadonlyArray<Save<unknown>>, roll: Dice): Change {
  const to = 2 + roll.number(list.length - 1);
  const run = list[to - 1]!.by.runId;
  const first = roll.chance(0.5) && run ? list.findIndex((save, index) => index > 0 && save.by.runId === run) + 1 : to;
  return { nodeId, path, kind: "changed", from: first - 1, to };
}

// A page ----------------------------------------------------------------------------------------

export interface PageState {
  /** The lines on top, or null for a page without them. */
  top: Array<[string, string]> | null;
  blocks: Array<{ lines: string[]; kind: "text" | "head" | "list" | "table" | "code"; space: number }>;
}

const listItem = (roll: Dice, word: NewWord) => `- ${roll.pick(["", "[ ] ", "[x] "])}${word()} ${word()}`;

function newBlock(roll: Dice, word: NewWord): PageState["blocks"][number] {
  const kind = roll.pick(["text", "text", "text", "head", "list", "list", "table", "code"] as const);
  const space = roll.chance(0.1) ? 3 : 1;
  switch (kind) {
    case "head":
      return { kind, space, lines: [`## ${word()} ${word()}`] };
    case "list":
      return { kind, space, lines: Array.from({ length: 1 + roll.number(4) }, () => `- [ ] ${word()} ${word()}`) };
    case "table":
      return { kind, space, lines: [`| ${word()} | ${word()} |`, "| --- | --- |", ...Array.from({ length: 1 + roll.number(3) }, () => `| ${word()} | ${word()} |`)] };
    case "code":
      return { kind, space, lines: ["```js", `const ${word()} = ${word()};`, "", `${word()}();`, "```"] };
    case "text":
      return { kind, space, lines: Array.from({ length: 1 + roll.number(2) }, () => `${word()} ${word()} ${word()}.`) };
  }
}

export const pages: Subject<PageState> = {
  start: (roll, word) => ({
    top: roll.chance(0.4) ? [["title", word()], ["status", word()], ["owner", word()]] : null,
    blocks: Array.from({ length: 3 + roll.number(6) }, () => newBlock(roll, word)),
  }),
  edit(state, roll, word, old) {
    const at = roll.number(state.blocks.length);
    const block = state.blocks[at];
    switch (roll.pick(["change", "change", "change", "add", "add", "drop", "move", "top", "space", "again"] as const)) {
      case "change": {
        if (!block) return;
        if (block.kind === "list") {
          const item = roll.number(block.lines.length);
          const what = roll.number(4);
          if (what === 0) block.lines.splice(item + roll.number(2), 0, listItem(roll, word));
          else if (what === 1 && block.lines.length > 1) block.lines.splice(item, 1);
          else if (what === 2) block.lines[item] = block.lines[item]!.replace("[ ]", "[x]");
          else block.lines[item] = `${block.lines[item]} ${word()}`;
        } else if (block.kind === "table") {
          const row = roll.number(block.lines.length);
          if (row === 1) block.lines.splice(2 + roll.number(block.lines.length - 1), 0, `| ${word()} | ${word()} |`);
          else block.lines[row] = `| ${word()} | ${word()} |`;
        } else if (block.kind === "code") block.lines[1] = `const ${word()} = ${word()};`;
        else if (block.kind === "head") block.lines = [`## ${word()} ${word()}`];
        else block.lines[roll.number(block.lines.length)] = `${word()} ${word()}.`;
        return;
      }
      case "add":
        state.blocks.splice(roll.number(state.blocks.length + 1), 0, newBlock(roll, word));
        return;
      case "drop":
        if (state.blocks.length > 1) state.blocks.splice(at, 1);
        return;
      case "move":
        if (block) state.blocks.splice(roll.number(state.blocks.length), 0, ...state.blocks.splice(at, 1));
        return;
      case "space":
        if (block) block.space = 1 + roll.number(3);
        return;
      case "top":
        if (!state.top) state.top = [["title", word()]];
        else if (roll.chance(0.2)) state.top.splice(roll.number(state.top.length + 1), 0, [`note_${word()}`, word()]);
        else if (roll.chance(0.2) && state.top.length > 1) state.top.splice(roll.number(state.top.length), 1);
        else state.top[roll.number(state.top.length)]![1] = word();
        return;
      case "again": {
        // Someone writes down again what stood there once.
        const once = old.length > 0 ? roll.pick(old).blocks : [];
        const missing = once.filter((was) => !state.blocks.some((is) => is.lines.join("\n") === was.lines.join("\n")));
        if (missing.length > 0) state.blocks.splice(roll.number(state.blocks.length + 1), 0, structuredClone(roll.pick(missing)));
      }
    }
  },
  write: ({ top, blocks }) =>
    (top ? `---\n${top.map(([key, value]) => `${key}: ${value}\n`).join("")}---\n\n` : "") +
    blocks.map((block, index) => block.lines.join("\n") + "\n".repeat(index === blocks.length - 1 ? 1 : block.space + 1)).join(""),
};

// A task's file, text and code --------------------------------------------------------------------

export interface LinesState {
  top: Array<[string, string]> | null;
  lines: string[];
  /** Blank lines at the end; -1: not even a last line end. */
  end: number;
}

const editLines = (state: LinesState, roll: Dice, line: () => string, old: readonly LinesState[]) => {
  const at = roll.number(state.lines.length);
  switch (roll.pick(["change", "change", "change", "add", "add", "drop", "move", "end", "again"] as const)) {
    case "change":
      if (state.lines.length > 0) state.lines[at] = line();
      return;
    case "add":
      state.lines.splice(roll.number(state.lines.length + 1), 0, ...Array.from({ length: 1 + roll.number(3) }, line));
      return;
    case "drop":
      if (state.lines.length > 1) state.lines.splice(at, 1 + roll.number(2));
      return;
    case "move":
      if (state.lines.length > 0) state.lines.splice(roll.number(state.lines.length), 0, ...state.lines.splice(at, 1));
      return;
    case "end":
      state.end = roll.number(4) - 1;
      return;
    case "again": {
      const once = old.length > 0 ? roll.pick(old).lines : [];
      const missing = once.filter((was) => /\w/.test(was) && !state.lines.includes(was));
      if (missing.length > 0) state.lines.splice(roll.number(state.lines.length + 1), 0, roll.pick(missing));
    }
  }
};

const writeLines = ({ lines, end }: LinesState) => (end < 0 ? lines.join("\n").replace(/\n+$/, "") : `${lines.join("\n")}\n${"\n".repeat(end)}`);

const taskLine = (roll: Dice, word: NewWord) => roll.pick([() => "", () => `${word()} ${word()}.`, () => `- [ ] ${word()} ${word()}`, () => `- [x] ${word()}`, () => `  - ${word()}`])();

export const tasks: Subject<LinesState> = {
  start: (roll, word) => ({
    top: [["id", "DEV-12"], ["title", word()], ["status", word()], ["priority", word()], ["assignee", word()]],
    lines: Array.from({ length: 2 + roll.number(8) }, () => taskLine(roll, word)),
    end: roll.number(3),
  }),
  edit(state, roll, word, old) {
    if (!roll.chance(0.35)) return editLines(state, roll, () => taskLine(roll, word), old);
    const top = state.top!;
    const at = 1 + roll.number(top.length - 1);
    if (roll.chance(0.15)) top.splice(at, 0, [`label_${word()}`, word()]);
    else if (roll.chance(0.1) && top.length > 3) top.splice(at, 1);
    else top[at]![1] = word();
  },
  write: (state) => `---\n${state.top!.map(([key, value]) => `${key}: ${value}\n`).join("")}---\n\n${writeLines(state)}`,
};

const codeLine = (roll: Dice, word: NewWord) =>
  roll.pick([() => "", () => "}", () => "  return null;", () => `function ${word()}(${word()}) {`, () => `  const ${word()} = ${word()};`, () => `  ${word()}();`, () => `// ${word()} ${word()} ${word()}`])();

export const code: Subject<LinesState> = {
  start: (roll, word) => ({ top: null, lines: Array.from({ length: 4 + roll.number(12) }, () => codeLine(roll, word)), end: 0 }),
  edit: (state, roll, word, old) => editLines(state, roll, () => codeLine(roll, word), old),
  write: writeLines,
};

// JSON --------------------------------------------------------------------------------------------

export interface JsonState {
  names: Array<[string, string | number]>;
  list: Array<{ id: string; is: string }>;
}

export const json: Subject<JsonState> = {
  start: (roll, word) => ({
    names: Array.from({ length: 2 + roll.number(4) }, () => [word(), word()]),
    list: Array.from({ length: roll.number(4) }, () => ({ id: word(), is: word() })),
  }),
  edit(state, roll, word) {
    switch (roll.pick(["set", "set", "name", "unname", "add", "drop", "change"] as const)) {
      case "set":
        if (state.names.length > 0) roll.pick(state.names)[1] = word();
        return;
      case "name":
        state.names.splice(roll.number(state.names.length + 1), 0, [word(), word()]);
        return;
      case "unname":
        if (state.names.length > 1) state.names.splice(roll.number(state.names.length), 1);
        return;
      case "add":
        state.list.splice(roll.number(state.list.length + 1), 0, { id: word(), is: word() });
        return;
      case "drop":
        if (state.list.length > 0) state.list.splice(roll.number(state.list.length), 1);
        return;
      case "change":
        if (state.list.length > 0) roll.pick(state.list).is = word();
    }
  },
  write: ({ names, list }) => `${JSON.stringify({ ...Object.fromEntries(names), list }, null, 2)}\n`,
};

// A sheet -----------------------------------------------------------------------------------------

/**
 * Rows and columns have ids that nobody sees: they say which one it is, whatever it is called by
 * now. The first column names the rows, and no two share a name.
 */
export interface SheetState {
  columns: Array<{ id: string; name: string }>;
  rows: Array<{ id: string; cells: Record<string, string> }>;
}

const cell = (roll: Dice, word: NewWord) => roll.pick([() => word(), () => word(), () => `${word()}, Inc.`, () => `the "${word()}"`, () => ""])();
const quote = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

function newColumn(word: NewWord): SheetState["columns"][number] {
  const name = `c_${word()}`;
  return { id: name, name };
}

function newRow(columns: SheetState["columns"], roll: Dice, word: NewWord): SheetState["rows"][number] {
  const name = word();
  return { id: name, cells: Object.fromEntries(columns.map(({ id }, index) => [id, index === 0 ? name : cell(roll, word)])) };
}

export const sheets: Subject<SheetState> = {
  start(roll, word) {
    const columns = Array.from({ length: 2 + roll.number(4) }, () => newColumn(word));
    return { columns, rows: Array.from({ length: 2 + roll.number(8) }, () => newRow(columns, roll, word)) };
  },
  edit(state, roll, word, old) {
    const row = state.rows.length > 0 ? roll.pick(state.rows) : null;
    const first = state.columns[0]!.id;
    const others = state.columns.slice(1);
    switch (roll.pick(["cell", "cell", "cell", "cell", "add", "add", "drop", "widen", "narrow", "sort", "again", "name", "title"] as const)) {
      case "cell":
        if (row && others.length > 0) row.cells[roll.pick(others).id] = cell(roll, word);
        return;
      case "add":
        state.rows.splice(roll.chance(0.6) ? state.rows.length : roll.number(state.rows.length + 1), 0, newRow(state.columns, roll, word));
        return;
      case "drop":
        if (state.rows.length > 1) state.rows.splice(roll.number(state.rows.length), 1);
        return;
      case "widen": {
        const column = newColumn(word);
        state.columns.splice(1 + roll.number(state.columns.length), 0, column);
        for (const each of state.rows) each.cells[column.id] = roll.chance(0.7) ? cell(roll, word) : "";
        return;
      }
      case "narrow": {
        if (others.length < 2) return;
        const { id } = roll.pick(others);
        state.columns = state.columns.filter((column) => column.id !== id);
        for (const each of state.rows) delete each.cells[id];
        return;
      }
      case "sort": {
        const by = roll.pick(state.columns).id;
        state.rows.sort((a, b) => (a.cells[by] ?? "").localeCompare(b.cells[by] ?? ""));
        return;
      }
      case "again": {
        const once = old.length > 0 ? roll.pick(old) : null;
        const missing = once?.rows.filter((was) => !state.rows.some((is) => is.id === was.id)) ?? [];
        if (missing.length === 0) return;
        const { id, cells } = roll.pick(missing);
        state.rows.push({ id, cells: Object.fromEntries(state.columns.map((column) => [column.id, cells[column.id] ?? ""])) });
        return;
      }
      case "name": {
        if (!row) return;
        // Now and then one it had before.
        const once = old.flatMap((each) => each.rows.filter(({ id }) => id === row.id).map(({ cells }) => cells[first]!));
        row.cells[first] = once.length > 0 && roll.chance(0.3) ? roll.pick(once) : word();
        return;
      }
      case "title": {
        const column = roll.pick(state.columns);
        const once = old.flatMap((each) => each.columns.filter(({ id }) => id === column.id).map(({ name }) => name));
        column.name = once.length > 0 && roll.chance(0.3) ? roll.pick(once) : `c_${word()}`;
      }
    }
  },
  write: ({ columns, rows }) => [columns.map(({ name }) => name), ...rows.map(({ cells }) => columns.map(({ id }) => cells[id] ?? ""))].map((cells) => `${cells.map(quote).join(",")}\n`).join(""),
};

// An artboard -------------------------------------------------------------------------------------

export interface Layer {
  id: string;
  /** A box holds layers; a text holds words. */
  text: string | null;
  style: string;
  inside: Layer[];
}

/** Six letters and digits, as the parser wants them, that are a word of their own. */
const layerId = (word: NewWord) => word().padEnd(6, "x");

const newLayer = (roll: Dice, word: NewWord, deep = 0): Layer =>
  deep < 2 && roll.chance(0.3)
    ? { id: layerId(word), text: null, style: `width: ${1 + roll.number(900)}px`, inside: Array.from({ length: 1 + roll.number(3) }, () => newLayer(roll, word, deep + 1)) }
    : { id: layerId(word), text: `${word()} ${word()}`, style: `color: rgb(${roll.number(255)}, 0, 0)`, inside: [] };

export const boxesOf = (layer: Layer): Layer[] => [...(layer.text === null ? [layer] : []), ...layer.inside.flatMap(boxesOf)];
export const layersOf = (layer: Layer): Layer[] => [layer, ...layer.inside.flatMap(layersOf)];

export const artboards: Subject<Layer> = {
  start: (roll, word) => ({ id: "hero0001", text: null, style: "width: 400px", inside: Array.from({ length: 2 + roll.number(5) }, () => newLayer(roll, word)) }),
  edit(root, roll, word, old) {
    const layers = layersOf(root).slice(1);
    const layer = layers.length > 0 ? roll.pick(layers) : null;
    const boxOf = (id: string) => boxesOf(root).find((box) => box.inside.some((each) => each.id === id))!;
    switch (roll.pick(["words", "words", "style", "style", "add", "add", "drop", "move", "again"] as const)) {
      case "words":
        if (layer?.text) layer.text = `${word()} ${word()}`;
        return;
      case "style":
        if (layer) layer.style = `color: rgb(0, ${roll.number(255)}, ${roll.number(255)})`;
        return;
      case "add": {
        const box = roll.pick(boxesOf(root));
        box.inside.splice(roll.number(box.inside.length + 1), 0, newLayer(roll, word, 1));
        return;
      }
      case "drop": {
        if (!layer || layers.length < 3) return;
        const box = boxOf(layer.id);
        box.inside.splice(box.inside.indexOf(layer), 1);
        return;
      }
      case "move": {
        if (!layer) return;
        const from = boxOf(layer.id);
        from.inside.splice(from.inside.indexOf(layer), 1);
        const box = roll.pick(boxesOf(root));
        box.inside.splice(roll.number(box.inside.length + 1), 0, layer);
        return;
      }
      case "again": {
        const here = new Set(layersOf(root).map((each) => each.id));
        const missing = old.flatMap((was) => layersOf(was)).filter((was) => layersOf(was).every((each) => !here.has(each.id)));
        if (missing.length > 0) roll.pick(boxesOf(root)).inside.push(structuredClone(roll.pick(missing)));
      }
    }
  },
  write(root) {
    const lines = (layer: Layer, deep: number): string => {
      const space = "  ".repeat(deep);
      const open = deep === 0 ? `<div data-artboard data-oid="${layer.id}" data-name="Hero" data-preset="square" data-x="0" data-y="0" style="${layer.style}">` : `<${layer.text === null ? "div" : "p"} data-oid="${layer.id}" style="${layer.style}">`;
      if (layer.text !== null) return `${space}${open}${layer.text}</p>`;
      if (layer.inside.length === 0) return `${space}${open}</div>`;
      return `${space}${open}\n${layer.inside.map((each) => lines(each, deep + 1)).join("\n")}\n${space}</div>`;
    };
    return `${lines(root, 0)}\n`;
  },
};
