import { describe, expect, it } from "vitest";
import type { Version } from "@/lib/storage/types";
import type { Change } from "../change";
import { stretchesOf } from "../undo-plan";
import { undoChanges, type UndoDeps, type UndoMessage, type UndoResult } from "../undo-run";
import { fileStorage } from "../undo-storage";
import { agent, alex, FakeFiles, riley, sam } from "./fake-files";
import { artboards, code, countWords, dice, json, pages, randomChange, randomSaves, sheets, tasks, wordMaker, type Dice, type Subject } from "./random-edits";

/*
 * The whole Undo at a bad moment: one to four files, while other people save, rename and delete
 * them, requests get lost and answers don't come back. Whatever Undo writes may only take out what
 * the change had added and put back what it had taken out, it writes a file at most once, and it
 * says what really happened.
 */

const RUNS = Number(import.meta.env.VITE_UNDO_RUNS ?? 3000) / 5;
const FIRST = Number(import.meta.env.VITE_UNDO_FIRST ?? 1);

const KINDS: Array<{ name: string; subject: Subject<any>; mediaType: string; hasLines: boolean }> = [
  { name: "page.md", subject: pages, mediaType: "text/markdown", hasLines: true },
  { name: "code.ts", subject: code, mediaType: "text/plain", hasLines: true },
  { name: "tokens.json", subject: json, mediaType: "application/json", hasLines: false },
  { name: "pipeline.csv", subject: sheets, mediaType: "text/csv", hasLines: false },
  { name: "tasks/DEV-12 Fix it.md", subject: tasks, mediaType: "text/markdown", hasLines: true },
  { name: "Launch/artboards/Hero.html", subject: artboards, mediaType: "text/html", hasLines: false },
];

/** What another person does to a text: other words for one of them, or a line of their own. */
function someoneEdits(text: string, hasLines: boolean, roll: Dice, word: () => string): { text: string; wrote: string; over: string | null } {
  const wrote = word();
  if (hasLines && roll.chance(0.4)) {
    const lines = text.split("\n");
    lines.splice(roll.number(lines.length + 1), 0, `${wrote} is new.`);
    return { text: lines.join("\n"), wrote, over: null };
  }
  const words = [...text.matchAll(/\bw\d+/g)];
  if (words.length === 0) return { text: `${text}${wrote}\n`, wrote, over: null };
  const { index, 0: over } = roll.pick(words);
  return { text: text.slice(0, index) + wrote + text.slice(index + over.length), wrote, over };
}

/** How much more often each word stood there because of a change. */
function added(files: FakeFiles, { nodeId, path, from, to }: Change, textAt: (version: number) => string): Map<string, number> {
  const net = new Map<string, number>();
  const add = (version: number, sign: number) => countWords(textAt(version)).forEach((times, word) => net.set(word, (net.get(word) ?? 0) + sign * times));
  for (const stretch of stretchesOf({ nodeId, path, kind: "changed", from, to }, [...files.versions(nodeId)].reverse())) {
    add(stretch.to, 1);
    add(stretch.from, -1);
  }
  return net;
}

const seen: Record<string, number> = {};

async function play(seed: number): Promise<void> {
  const roll = dice(seed);
  const word = wordMaker(100_000);
  const files = new FakeFiles(roll.chance(0.5)).folder("Marketing");
  const kinds = new Map<string, (typeof KINDS)[number]>();
  const changes: Change[] = [];
  for (let left = 1 + (roll.chance(0.5) ? roll.number(4) : 0); left > 0; left -= 1) {
    const kind = roll.pick(KINDS);
    const id = `f${left}`;
    const list = randomSaves(kind.subject, [riley, sam, agent, { ...agent, runId: "run-2" }], roll);
    if (list.length < 2) continue;
    const name = `${left} ${kind.name}`;
    files.file(id, list[0]!.text, { by: list[0]!.by, name, mediaType: kind.mediaType });
    for (const { text, by } of list.slice(1)) files.save(id, text, by);
    kinds.set(id, kind);
    changes.push(randomChange(id, files.path(id), list, roll));
  }
  if (changes.length === 0) return;

  /** Words others wrote while Undo was at work, by file: nobody may take them out. */
  const wrote = new Map<string, Set<string>>();
  const [busy, bad] = [roll.chance(0.7) ? 0.12 : 0, roll.chance(0.4) ? 0.08 : 0];
  const cut = roll.chance(0.1) ? roll.number(30) : Infinity;
  const story: string[] = [];
  let calls = 0;
  files.before = () => {
    if (!roll.chance(busy)) return;
    const id = roll.pick([...kinds.keys()]);
    const text = files.text(id);
    if (text === null) return;
    const what = roll.number(20);
    if (what === 0) files.remove(id);
    else if (what === 1) files.move(id, { name: `${word()} ${kinds.get(id)!.name}` });
    else {
      const edit = someoneEdits(text, kinds.get(id)!.hasLines, roll, word);
      const mine = wrote.get(id) ?? new Set();
      if (edit.over) mine.delete(edit.over);
      wrote.set(id, mine.add(edit.wrote));
      files.save(id, edit.text, roll.pick([riley, sam, agent]));
      story.push(`${id}: someone writes ${edit.wrote}${edit.over ? ` over ${edit.over}` : ""} as ${files.newest(id).version}`);
    }
  };
  files.network = (call) => {
    calls += 1;
    if (calls > cut) return "lost";
    const lost = roll.chance(bad) ? (roll.chance(0.5) ? "lost" : "unanswered") : undefined;
    if (lost) story.push(`${call} ${lost}`);
    return lost;
  };

  const told: UndoMessage[] = [];
  const storage = fileStorage(files.client, files.moveTicket);
  const deps: UndoDeps = {
    storageOf: () => storage,
    me: alex.userId,
    canWrite: () => true,
    agentAt: () => null,
    isUnsaved: () => false,
    isDeleted: () => false,
    inside: (id) => files.inside(id),
    show: () => {},
    during: (_kind, _node, write) => write(),
    ask: async () => true,
    tell: (message) => told.push(message),
    seeBoth: () => {},
    wait: async () => {},
  };

  /** What Undo itself wrote, from now on. */
  const marks = new Map<string, number>();
  const mark = () => kinds.forEach((_, id) => marks.set(id, files.newest(id).version));
  const own = (id: string) => files.versions(id).filter((version: Version) => version.version > marks.get(id)! && version.createdBy === alex);

  const check = async (asked: readonly Change[], result: UndoResult) => {
    const message = told[told.length - 1]!;
    story.push(`=> ${message.title} ${message.text ?? ""}`);
    for (const change of asked) {
      const { nodeId: id } = change;
      const written = own(id);
      expect(written.length, `${id} is written once`).toBeLessThanOrEqual(1);
      const isIn = (list: readonly Change[]) => list.some((each) => each.nodeId === id);
      const left = result.left.find((each) => each.change.nodeId === id);
      expect([isIn(result.undone), isIn(result.gone), left !== undefined].filter(Boolean), `${id} has one answer`).toHaveLength(1);
      if (isIn(result.undone)) expect(written, `${id} is undone`).toHaveLength(1);
      // Whether a write arrived can stay unknown: when the network is gone, or by now the file.
      else if (left?.why !== "lost" && files.text(id) !== null) expect(written, `${id} is left alone: ${left?.why ?? "gone"}`).toHaveLength(0);
      if (written.length === 0) continue;

      const { version } = written[0]!;
      const [was, is] = [countWords(files.textAt(id, version - 1)), countWords(files.textAt(id, version))];
      const net = added(files, change, (at) => files.textAt(id, at));
      for (const name of new Set([...was.keys(), ...is.keys()])) {
        const [before, after] = [was.get(name) ?? 0, is.get(name) ?? 0];
        // One that stood there twice, because someone wrote the old words down again, may go once.
        if (after < before && after === 0) expect(net.get(name) ?? 0, `${id}: ${name} went, and wasn't the change's`).toBeGreaterThan(0);
        if (after > before) expect(net.get(name) ?? 0, `${id}: ${name} came, and the change didn't take it out`).toBeLessThan(0);
      }
    }
    if (asked.length > 1 && result.undone.length > 0) {
      const all = result.undone.length === asked.length;
      expect(message.title).toMatch(all ? new RegExp(` in ${asked.length} files$`) : new RegExp(` in ${result.undone.length} of ${asked.length} files$`));
    }
    for (const [id, words] of wrote) {
      const text = files.textAt(id, files.newest(id).version);
      for (const each of words) expect(countWords(text).get(each), `${id}: ${each} was written by someone else`).toBeGreaterThan(0);
    }
    const answer = result.undone.length === asked.length ? "all" : result.undone.length > 0 ? "some" : (result.left[0]?.why ?? "gone");
    seen[answer] = (seen[answer] ?? 0) + 1;
  };

  try {
    mark();
    let result = await undoChanges(changes, deps);
    await check(changes, result);
    for (let clicks = roll.number(4); clicks > 0 && result.back.length > 0; clicks -= 1) {
      const asked = result.back;
      mark();
      result = (await told[told.length - 1]!.action!.run()) as UndoResult;
      await check(asked, result);
    }
  } catch (error) {
    const at = /\bf\d+/.exec(error instanceof Error ? error.message : "")?.[0];
    const texts = at ? files.versions(at).flatMap(({ version, createdBy }) => [`--- ${at} ${version}, ${createdBy.runId ?? createdBy.name}`, files.textAt(at, version)]) : [];
    throw new Error([`seed ${seed}: ${error instanceof Error ? error.message : String(error)}`, ...changes.map((change) => JSON.stringify(change)), ...story, ...files.calls, ...texts].join("\n"));
  }
}

describe("undoing while others work and the network fails", { timeout: 120_000 }, () => {
  it("takes nobody's words out, writes once, and says what happened", async () => {
    const failures: string[] = [];
    for (let seed = FIRST; seed < FIRST + RUNS; seed += 1) {
      await play(seed).catch((error: Error) => failures.push(error.message));
    }
    if (import.meta.env.VITE_SHOW_PLANS) console.log(seen);
    failures.sort((a, b) => a.length - b.length);
    expect(failures.length, `${failures.length} of ${RUNS} runs:\n${failures[0]}`).toBe(0);
    // Every way it can end came up, so the checks above did their work. A few runs are too few for that.
    if (RUNS < 500) return;
    for (const answer of ["all", "some", "gone", "changed later", "offline", "lost", "not there"]) expect(seen[answer], answer).toBeGreaterThan(0);
  });
});
