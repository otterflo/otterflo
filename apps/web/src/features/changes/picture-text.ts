import { taskPriorityLabels, taskStatusLabels, type TaskPriority, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { pageLines } from "@/features/files/home/previews";
import { formatDay } from "@/features/tasks/format";
import { descriptionOf, splitTaskText } from "@/features/tasks/task-text";
import { lineHunks, linesOf, type Marked } from "./line-diff";
import { editsOf } from "./merge-units";
import type { Picture } from "./picture-of";
import { aroundChange, isRewritten, wordDiff } from "./word-diff";

/* The pictures of texts: a page in plain words, a task in what changed about it, code in lines. */

/** New lines shown one under the other, and lines of any kind. */
const NEW_LINES = 3;
const MOST_LINES = 5;

const withMore = (picture: Picture, more: number): Picture => (more > 0 ? { ...picture, more } : picture);

/** One line of words, cut to where it changed. */
function wordsPicture(parts: readonly Marked[], others = 0): Picture {
  const { parts: shown, more } = aroundChange(parts);
  return withMore({ kind: "words", parts: shown }, more + others);
}

// Pages -----------------------------------------------------------------------------------

interface Line {
  text: string;
  heading?: boolean;
}

/** One thing that changed in a page: a line that came, one that went, or one that says something else now. */
type Item = { was: Line; is?: undefined } | { was?: undefined; is: Line } | { was: Line; is: Line; words: Marked[] };

/** So far down a changed line is looked for among the new ones, and for so many of them. Only the first few are shown. */
const REACH = 20;
const MOST_LOOKS = 400;

function itemsOf(before: readonly Line[], after: readonly Line[]): Item[] {
  const items: Item[] = [];
  let looks = 0;
  for (const { from, to, start, end } of editsOf(before.map((line) => line.text), after.map((line) => line.text))) {
    const added = after.slice(start, end);
    let next = 0;
    const addTo = (until: number) => {
      for (; next < until; next++) items.push({ is: added[next]! });
    };
    for (const was of before.slice(from, to)) {
      let words: Marked[] = [];
      const near = looks < MOST_LOOKS ? added.slice(next, next + REACH) : [];
      looks += near.length;
      const at = near.findIndex((is) => !isRewritten((words = wordDiff(was.text, is.text))));
      if (at < 0) {
        items.push({ was });
        continue;
      }
      addTo(next + at);
      items.push({ was, is: added[next]!, words });
      next++;
    }
    addTo(added.length);
  }
  return items;
}

/** Lines that only stand somewhere else now, and everything else that changed. */
function withoutMoved(items: readonly Item[]): { moved: Line[]; rest: Item[] } {
  const came = new Set(items.flatMap((item) => (item.was ? [] : [item.is.text])));
  const both = new Set(items.flatMap((item) => (item.is || !came.has(item.was.text) ? [] : [item.was.text])));
  if (both.size === 0) return { moved: [], rest: [...items] };
  const isMoved = (item: Item) => (!item.is && both.has(item.was.text)) || (!item.was && both.has(item.is.text));
  return { moved: items.flatMap((item) => (!item.is && both.has(item.was.text) ? [item.was] : [])), rest: items.filter((item) => !isMoved(item)) };
}

const sideOf = (words: readonly Marked[], other: "added" | "removed") =>
  aroundChange(words, { context: 30, room: 90 })
    .parts.filter((part) => part.mark !== other)
    .map((part) => part.text)
    .join("")
    .trim();

function itemsPicture(items: readonly Item[], code = false): Picture | null {
  const [first] = items;
  if (!first) return null;
  if (items.length === 1) {
    if (first.was && first.is) return wordsPicture(first.words);
    return wordsPicture([first.was ? { text: first.was.text, mark: "removed" } : { text: first.is.text, mark: "added" }]);
  }
  const line = ({ text, heading }: Line, mark: "added" | "removed") => ({ text: text.slice(0, 300), mark, ...(heading ? { heading } : {}) });
  const most = items.every((item) => !item.was) || items.every((item) => !item.is) ? NEW_LINES : MOST_LINES;
  const lines: ReturnType<typeof line>[] = [];
  let shown = 0;
  for (const item of items) {
    if (lines.length + (item.was && item.is ? 2 : 1) > most) break;
    if (item.was && item.is) lines.push(line({ ...item.was, text: sideOf(item.words, "added") }, "removed"), line({ ...item.is, text: sideOf(item.words, "removed") }, "added"));
    else lines.push(item.was ? line(item.was, "removed") : line(item.is, "added"));
    shown++;
  }
  return withMore({ kind: "lines", lines, ...(code ? { code } : {}) }, items.length - shown);
}

/** Code, which keeps its backslashes, a character that a backslash keeps from being Markdown, and the end of a line that breaks there. */
const KEPT = /`[^`\n]*`|\\([!-/:-@[-`{-~])|\\[ \t]*$|(?<! ) {2,}$/gm;
/** Where such a character waits meanwhile, so that nobody takes it for Markdown. */
const ASIDE = 0xe000;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };

/** A page's lines as its reader sees them. */
function plainLines(text: string, max = Infinity): Line[] {
  const kept = text.replace(KEPT, (all, character?: string) => (character ? String.fromCharCode(ASIDE + character.charCodeAt(0)) : all.startsWith("`") ? all : "\n"));
  return pageLines(kept, max).map(({ kind, text: words }) => ({
    text: words.replace(/&(amp|lt|gt|quot|nbsp);/g, (_, name: string) => NAMED[name]!).replace(/[\ue021-\ue07e]/g, (character) => String.fromCharCode(character.charCodeAt(0) - ASIDE)),
    ...(kind === "heading" ? { heading: true } : {}),
  }));
}
const writtenLines = (text: string): Line[] => linesOf(text).flatMap((line) => (line.trim() ? [{ text: line.trimEnd() }] : []));

const BOX = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](?=\s)/;

/** Boxes someone ticked or cleared, when that is all that changed. */
function ticks(before: readonly Line[], after: readonly Line[]): Array<{ text: string; isChecked: boolean }> | null {
  if (before.length !== after.length) return null;
  const found: Array<{ text: string; isChecked: boolean }> = [];
  for (const [index, { text }] of after.entries()) {
    const was = before[index]!.text;
    if (was === text) continue;
    if (!BOX.test(was) || !BOX.test(text) || was.replace(BOX, "$1") !== text.replace(BOX, "$1")) return null;
    found.push({ text: plainLines(text, 1)[0]?.text ?? "", isChecked: BOX.exec(text)![2] !== " " });
  }
  return found.length > 0 ? found : null;
}

/** The first thing that was moved, the section it is in now when that is another, and how many more there are. */
function whatMoved(before: readonly Line[], after: readonly Line[], moved: readonly Line[]): { text: string; to: string | null; more: number } | null {
  const [first] = moved;
  if (!first) return null;
  const inSections = (lines: readonly Line[]) => {
    let section: string | null = null;
    return lines.map(({ text, heading }) => ({ text, section: heading ? ((section = text), null) : section }));
  };
  const [was, is] = [inSections(before), inSections(after)];
  if (moved.every(({ heading }) => heading)) {
    // The least that moved is a heading. Whoever took a line over it moved the line.
    const texts = new Set(moved.map(({ text }) => text));
    const [stayed, stays] = [was, is].map((lines) => lines.filter(({ text }) => !texts.has(text))) as [typeof was, typeof is];
    const crossed = stays.filter(({ section }, index) => section !== stayed[index]?.section);
    if (crossed[0]) return { text: crossed[0].text, to: crossed[0].section, more: crossed.length - 1 };
  }
  const [from, to] = [was, is].map((lines) => lines.find(({ text }) => text === first.text)?.section ?? null);
  return { text: first.text, to: to && to !== from ? to : null, more: moved.length - 1 };
}

/** What changed in a page, in the words a reader sees. When those are the same, as it is written. */
export function pagePicture(before: string, after: string): Picture | null {
  const [old, now] = [plainLines(before), plainLines(after)];
  const { moved, rest } = withoutMoved(itemsOf(old, now));
  if (rest.length > 0) return itemsPicture(rest);
  const line = whatMoved(old, now, moved);
  if (line) return wordsPicture([{ text: `${line.text} ` }, { text: line.to ? `Moved to ${line.to}` : "Moved", mark: "added" }], line.more);
  const [was, is] = [writtenLines(before), writtenLines(after)];
  const [first, ...others] = ticks(was, is) ?? [];
  if (first) return wordsPicture([{ text: `${first.text} ` }, { text: first.isChecked ? "Checked" : "Not checked", mark: "added" }], others.length);
  const written = withoutMoved(itemsOf(was, is)).rest;
  // The lines around a page's fields say nothing beside the fields.
  const fields = written.filter((item) => (item.is ?? item.was)!.text !== "---");
  return itemsPicture(fields.length > 0 ? fields : written, true);
}

/** The words that went and the ones that came, piece by piece, and how many lines only stand somewhere else. As a reader sees them. */
export function wordsMoved(before: string, after: string): { went: string[]; came: string[]; moved: number } {
  const { moved, rest } = withoutMoved(itemsOf(plainLines(before), plainLines(after)));
  const [went, came]: [string[], string[]] = [[], []];
  for (const item of rest) {
    const words: readonly Marked[] = item.was && item.is ? item.words : item.was ? [{ text: item.was.text, mark: "removed" }] : [{ text: item.is.text, mark: "added" }];
    for (const { text, mark } of words) if (mark) (mark === "removed" ? went : came).push(text);
  }
  return { went, came, moved: moved.length };
}

/** What changed in a text people write line by line, as they write it. */
export const textPicture = (before: string, after: string): Picture | null => itemsPicture(withoutMoved(itemsOf(writtenLines(before), writtenLines(after))).rest);

/** A new page's first lines. Its title isn't one of them: the line above the picture says it. */
export function newPagePicture(text: string): Picture | null {
  const [title, ...lines] = plainLines(text);
  if (!title) return null;
  return itemsPicture((title.heading && lines.length > 0 ? lines : [title, ...lines]).map((is) => ({ is })));
}

// Tasks -----------------------------------------------------------------------------------

/** What a task's file says about it, by field. A list's entries stand in lines of their own. */
function fieldsOf(head: string): Map<string, string> {
  const plain = (value: string) => value.replace(/^(["'])(.*)\1$/, "$2").trim();
  const fields = new Map<string, string>();
  let list: string | null = null;
  for (const line of linesOf(head)) {
    const [, name, value = ""] = /^([A-Za-z_][\w-]*)\s*:\s*(.*?)\s*$/.exec(line) ?? [];
    if (name) {
      const entries = /^\[(.*)\]$/.exec(value)?.[1];
      fields.set(name.toLowerCase(), entries === undefined ? plain(value) : entries.split(",").map((entry) => plain(entry.trim())).filter(Boolean).join("\n"));
      list = value ? null : name.toLowerCase();
      continue;
    }
    const entry = /^\s*-\s+(.*?)\s*$/.exec(line)?.[1];
    if (list && entry) fields.set(list, [fields.get(list), plain(entry)].filter(Boolean).join("\n"));
  }
  return fields;
}

const came = (text: string): Marked => ({ text, mark: "added" });
const went = (text: string): Marked => ({ text, mark: "removed" });
const both = (was: string, is: string) => [...(was ? [went(was)] : []), ...(is ? [came(is)] : [])];
const spelled = (word: string) => word.replace(/_/g, " ");

type NameOf = (ref: string) => string | null;

/** What a task's file says first when nothing is written there. */
const USUAL = { status: "todo", priority: "none" } as const;

/** Each field in words, the ones people look for first. The others (its place in the list, its ID) say nothing here. */
const FIELDS: Record<string, (was: string, is: string, nameOf: NameOf) => Marked[]> = {
  status: (_, is) => [{ text: "Moved to " }, came(taskStatusLabels[is as TaskStatus] ?? spelled(is))],
  title: (was, is) => [{ text: "Called " }, ...wordDiff(was, is)],
  assignee: (_, is, nameOf) => [{ text: "Assigned to " }, came(is ? (nameOf(is) ?? "someone else") : "nobody")],
  reviewer: (was, is, nameOf) => [{ text: "Reviewer " }, ...(is ? [came(nameOf(is) ?? "someone else")] : [went(nameOf(was) ?? "someone")])],
  priority: (was, is) => [{ text: "Priority " }, ...both(...([was, is].map((each) => (each === "none" ? "" : (taskPriorityLabels[each as TaskPriority] ?? spelled(each)))) as [string, string]))],
  due: (was, is) => [{ text: "Due " }, ...both(...([was, is].map((day) => formatDay(day) ?? day) as [string, string]))],
  labels: (was, is) => {
    const [old, now] = [was, is].map((labels) => labels.split("\n").filter(Boolean)) as [string[], string[]];
    const labels = [...old.filter((label) => !now.includes(label)).map(went), ...now.filter((label) => !old.includes(label)).map(came)];
    return labels.length === 0 ? [] : [{ text: labels.length === 1 || new Set(labels.map((label) => label.mark)).size === 2 ? "Label " : "Labels " }, ...labels];
  },
  parent: (was, is) => [{ text: "Part of " }, ...both(was, is)],
  design: (was, is) => [{ text: "Design " }, ...both(...([was, is].map((path) => path.split("/").filter(Boolean).pop() ?? "") as [string, string]))],
};

/** So many fields in one line. */
const MOST_FIELDS = 3;

/** What changed about a task in plain words, else what changed in its text. */
export function taskPicture(before: string, after: string, nameOf: NameOf): Picture | null {
  const [was, is] = [before, after].map(splitTaskText) as [ReturnType<typeof splitTaskText>, ReturnType<typeof splitTaskText>];
  const [old, now] = [fieldsOf(was.head), fieldsOf(is.head)];
  const said = Object.entries(FIELDS).flatMap(([field, say]) => {
    const usual = USUAL[field as keyof typeof USUAL] ?? "";
    const [from, to] = [old.get(field) || usual, now.get(field) || usual];
    const words = from === to ? [] : say(from, to, nameOf);
    return words.length > 0 ? [words] : [];
  });
  const [text, newText] = [descriptionOf(was.body), descriptionOf(is.body)];
  const inText = text ? pagePicture(text, newText) : newText ? itemsPicture(plainLines(newText).map((line) => ({ is: line }))) : null;
  if (said.length === 0) return inText;
  const parts = said.slice(0, MOST_FIELDS).flatMap((words, index) => (index === 0 ? words : [{ text: " · " }, ...words]));
  // A label beside another is a chip of its own, but plain words that meet are one text.
  const joined: Marked[] = [];
  for (const part of parts) {
    const last = joined[joined.length - 1];
    if (last && !last.mark && !part.mark) last.text += part.text;
    else joined.push({ ...part });
  }
  return withMore({ kind: "words", parts: joined }, said.length - Math.min(said.length, MOST_FIELDS) + (inText ? 1 : 0));
}

/** A new task's text. Its title says the rest. */
export const newTaskPicture = (text: string): Picture | null => itemsPicture(plainLines(descriptionOf(splitTaskText(text).body)).map((is) => ({ is })));

// Code and other text -----------------------------------------------------------------------

/** From here on a line can be wider than the picture, so its start is cut when it says nothing new. */
const WIDE = 80;

/** Two versions of a line without the start they share, when they would be cut before they differ. */
function fromChange(was: string, is: string): [string, string] {
  let same = 0;
  while (same < was.length && was[same] === is[same]) same++;
  if (same < WIDE / 2 || Math.max(was.length, is.length) < WIDE) return [was, is];
  const near = was.slice(0, same - 12).search(/\S*$/);
  const at = near > same - 40 ? near : same - 20;
  return [`…${was.slice(at)}`, `…${is.slice(at)}`];
}

/** The lines that went and the lines that came, without the space they all begin with. */
export function linesPicture(before: string, after: string, code: boolean): Picture | null {
  const trimmed = (text: string) => linesOf(text).map((line) => line.trimEnd()).join("\n");
  const hunks = lineHunks(trimmed(before), trimmed(after)).map(({ removed, added }) => {
    const [was, is] = [removed, added].map((lines) => lines.filter(Boolean)) as [string[], string[]];
    was.forEach((line, index) => {
      if (is[index] !== undefined) [was[index], is[index]] = fromChange(line, is[index]);
    });
    return { was, is };
  });
  const lines: Array<{ text: string; mark: "added" | "removed" }> = [];
  for (const { was, is } of hunks) {
    const room = MOST_LINES - lines.length;
    // Some of both: what is there now says more than what was.
    const old = Math.min(was.length, Math.max(Math.floor((room * 2) / 5), room - is.length));
    lines.push(...was.slice(0, old).map((text) => ({ text, mark: "removed" as const })), ...is.slice(0, room - old).map((text) => ({ text, mark: "added" as const })));
  }
  if (lines.length === 0) return null;
  const indents = lines.filter(({ text }) => !text.startsWith("…")).map(({ text }) => /^\s*/.exec(text)![0]);
  const indent = indents.reduce((shared, next) => {
    let same = 0;
    while (same < shared.length && shared[same] === next[same]) same++;
    return shared.slice(0, same);
  }, indents[0] ?? "").length;
  const all = hunks.reduce((sum, { was, is }) => sum + was.length + is.length, 0);
  const shown = lines.map(({ text, mark }) => ({ text: (text.startsWith("…") ? text : text.slice(indent)).slice(0, 300), mark }));
  return withMore({ kind: "lines", lines: shown, ...(code ? { code } : {}) }, all - lines.length);
}
