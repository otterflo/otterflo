import type { DiffAnchor, DiffFile } from "@/features/diff";
import { lineAt } from "@/features/diff/model";
import type { MessageAboutPart } from "@/lib/api/types";
import { splitPath } from "@/features/github/pull/format";

/*
 * What somebody can point at in a change, to say what they want done with it: a file, lines of one, a
 * check, somebody's comment. How each is named on the message box's chip, and what the agent gets of it.
 */

export type ChangePart =
  | { kind: "file"; path: string }
  | { kind: "line"; anchor: DiffAnchor; text: string }
  | { kind: "check"; id: string; name: string }
  | { kind: "comment"; id: string; name: string; text: string };

const lines = ({ line, startLine = line }: Pick<DiffAnchor, "line" | "startLine">): [number, number] => (startLine < line ? [startLine, line] : [line, startLine]);

/** "line 14", "lines 14 to 20". */
export function lineWords(anchor: Pick<DiffAnchor, "line" | "startLine">): string {
  const [from, to] = lines(anchor);
  return from === to ? `line ${from}` : `lines ${from} to ${to}`;
}

/** Its words on the chip: "customer-list.tsx, lines 14 to 20", "Drew's comment". */
export function partLabel(part: ChangePart): string {
  switch (part.kind) {
    case "file":
      return splitPath(part.path).name;
    case "line":
      return `${splitPath(part.anchor.path).name}, ${lineWords(part.anchor)}`;
    case "check":
    case "comment":
      return part.name;
  }
}

/** What goes out with the message. A path goes in a label: an id takes no spaces. */
export function partInput(part: ChangePart): MessageAboutPart {
  switch (part.kind) {
    case "file": {
      const { dir, name } = splitPath(part.path);
      return { kind: "file", label: name, ...(dir ? { in: { label: dir } } : {}) };
    }
    case "line": {
      const words = lineWords(part.anchor);
      const removed = part.anchor.side === "LEFT" ? ", as it was before" : "";
      return { kind: "line", label: `${words.replace(/^l/, "L")}${removed}`, in: { label: part.anchor.path }, place: words, ...(part.text.trim() ? { text: part.text } : {}) };
    }
    case "check":
      return { kind: "check", label: part.name, id: part.id };
    case "comment":
      return { kind: "comment", label: part.name, id: part.id, ...(part.text.trim() ? { text: part.text } : {}) };
  }
}

/** The API takes no longer comment with a run. */
const LONGEST_NOTE = 4_000;

/**
 * What is written on a task about a part of its change: where it is, then the words. The place is in them,
 * since people read the task too.
 */
export function partNote(part: ChangePart | null, words: string): string {
  const text = words.trim();
  if (!part) return text.slice(0, LONGEST_NOTE);
  const where = ((): string => {
    switch (part.kind) {
      case "file":
        return `On \`${part.path}\`:`;
      case "line":
        return `On \`${part.anchor.path}\`, ${lineWords(part.anchor)}${part.anchor.side === "LEFT" ? ", as it was before" : ""}:`;
      case "check":
        return `On the check "${part.name}":`;
      case "comment":
        return `On ${part.name}${part.text.trim() ? `, "${excerpt(part.text)}"` : ""}:`;
    }
  })();
  return `${where}\n\n${text}`.slice(0, LONGEST_NOTE);
}

const excerpt = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
};

export function samePart(one: ChangePart | null, other: ChangePart | null): boolean {
  return one === other || (one !== null && other !== null && partKey(one) === partKey(other));
}

const partKey = (part: ChangePart): string =>
  part.kind === "file" ? `file:${part.path}` : part.kind === "line" ? `line:${part.anchor.path}:${part.anchor.side}:${lines(part.anchor).join("-")}` : `${part.kind}:${part.id}`;

/** The words of the lines somebody pointed at, as the change has them. */
export function textAt(file: Pick<DiffFile, "hunks">, anchor: DiffAnchor): string {
  const { side, startSide = side, startLine } = anchor;
  const all = file.hunks.flatMap((hunk) => hunk.lines);
  const last = all.findIndex((line) => lineAt(line, side, anchor.line));
  if (last < 0) return "";
  const first = startLine === undefined ? last : all.findIndex((line) => lineAt(line, startSide, startLine));
  const [from, to] = first < 0 ? [last, last] : first < last ? [first, last] : [last, first];
  return all
    .slice(from, to + 1)
    .map((line) => line.text)
    .join("\n");
}

/** "Drew's comment", "James' comment". */
export function commentName(who: string): string {
  const first = who.trim().split(/\s+/)[0] || who;
  return `${first}'${/s$/i.test(first) ? "" : "s"} comment`;
}
