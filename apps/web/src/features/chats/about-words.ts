import type { MessageAboutPart, MessageAboutRead } from "@/lib/api/types";
import type { OpenItem } from "@/shell/open-item";
import { WHOLE_GUIDE } from "@/features/guide/about-guide";
import { plural } from "./format";

/*
 * What a message was about, in the few words that stand over it: the thing, and the part of it the
 * person pointed at. And where it opens. A reader who can't open the thing gets nothing at all: no
 * words, no icon and no room. Plain functions, tested without a browser.
 */

/** What a message was about, for someone who may know. */
export type AboutThing = Exclude<MessageAboutRead, { hidden: true }>;

/** The thing, or null when the message says none and when the reader can't open it. */
export function aboutThing(about: MessageAboutRead | null | undefined): AboutThing | null {
  return about && !about.hidden ? about : null;
}

/** The words pages point with, which have a plain plural. A page may send others. */
const PARTS = new Set(["line", "passage", "layer", "artboard", "row", "step", "run", "rule", "comment", "file", "check", "change", "email"]);

/** "The last line", "3 layers", "4 parts" for parts of more than one kind; "" for the whole thing. */
export function partWords(parts: readonly MessageAboutPart[]): string {
  if (parts.length < 2) return parts[0]?.label.trim() ?? "";
  const kind = parts.every((part) => part.kind === parts[0]!.kind) ? parts[0]!.kind : "";
  return PARTS.has(kind) ? plural(parts.length, kind, `${kind}s`) : `${parts.length} parts`;
}

/** What opens it. Null for what has no page of its own to open. */
export function aboutItem({ kind, id, name, nodeId }: AboutThing): OpenItem | null {
  const file = nodeId ? { id: nodeId, name } : undefined;
  switch (kind) {
    case "node":
      return { kind: "node", node: { id, name } };
    case "task":
      return { kind: "task", id, title: name, file };
    case "project":
      return { kind: "project", project: { id, name }, folder: file };
    case "routine":
      return { kind: "routine", routine: { id, name } };
    case "account":
      return { kind: "account", account: { id } };
    case "database":
      return { kind: "database", source: { id, name } };
    case "table": {
      const [source, ...table] = id.split("/");
      return table.length > 0 ? { kind: "table", source: { id: source! }, tableId: table.join("/") } : null;
    }
    case "pull": {
      const [mountId, number] = id.split("/");
      return Number(number) > 0 ? { kind: "pull", mountId: mountId!, number: Number(number) } : null;
    }
    case "chat":
      return { kind: "chat", chat: { id, title: name } };
    case "guide":
      return { kind: "guide", teamId: id === WHOLE_GUIDE ? null : id };
    default:
      return null;
  }
}
