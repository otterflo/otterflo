import type { ReactNode } from "react";
import type { MessageAbout, MessageAboutPart } from "@/lib/api/types";

/*
 * What the next message is about, at the top of the message box: the thing on the page beside the
 * chat, or the part of it the person pointed at. The page says what it is; the box shows it, lets it
 * be taken away, and sends it along. Only its kind, id and parts go out, and only to a server that
 * knows the field; an older one gets the file itself, attached, as before, and nothing of the rest,
 * which the box doesn't show there either.
 */

/** What the box shows of it. */
export interface BoxAbout extends MessageAbout {
  /** The words on the chip: "The last line", "3 layers in Invite screen". */
  label: string;
  /** 14 px, instead of the icon the box draws for the thing (./box-chips.tsx). Null: none. */
  icon?: ReactNode;
  /** What the empty box says meanwhile: "Ask for a change to all four". */
  placeholder?: string;
}

/** What the next message is about, and how to take it away: first what was pointed at, then the page's own thing. */
export interface AboutHere {
  about: BoxAbout | null;
  clear: () => void;
}

/*
 * What the API takes of it (contracts/product-api.md, "What a message is about"). It refuses the whole
 * message for one field that doesn't fit, so what doesn't is cut or left out: the words on the chip
 * still say what is meant.
 */
const MAX_PARTS = 10;
const MAX_LABEL = 200;
const MAX_TEXT = 2_000;
/** An id of a part: a word of at most 100 characters. A file's path isn't one: it goes in a label. */
const PART_ID = /^[^\s\p{Cc}]{1,100}$/u;
const PART_KIND = /^[a-z][a-z0-9-]{0,31}$/;

/** At most `most` characters, never half of one (an emoji is two). */
const cut = (words: string, most: number) => (words.length > most ? words.slice(0, most).replace(/[\uD800-\uDBFF]$/, "") : words);
const oneLine = (words: string, most: number) => cut(words.replace(/\s+/g, " ").trim(), most);

/** The fields that say something. */
const filled = <T extends object>(fields: T): Partial<T> => Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as Partial<T>;
const partId = (id: string | undefined) => (id && PART_ID.test(id) ? id : undefined);
const versionOf = (version: number | undefined) => (version && Number.isInteger(version) && version > 0 ? version : undefined);

/** A part within the API's limits, without what it doesn't say; null when it has no words of its own. */
function partInput(part: MessageAboutPart): MessageAboutPart | null {
  const label = oneLine(part.label, MAX_LABEL);
  if (!label || !PART_KIND.test(part.kind)) return null;
  const inside = filled({ id: partId(part.in?.id), label: oneLine(part.in?.label ?? "", MAX_LABEL) });
  return {
    kind: part.kind,
    label,
    ...filled({
      id: partId(part.id),
      in: Object.keys(inside).length ? inside : undefined,
      place: oneLine(part.place ?? "", MAX_LABEL),
      text: cut(part.text ?? "", MAX_TEXT),
      version: versionOf(part.version),
      fromVersion: versionOf(part.fromVersion),
    }),
  };
}

/** Whether a message can tell this server that it is about this: an older one takes a file and nothing else. */
export const canBeAbout = (about: MessageAbout, messageFields: readonly string[] | null | undefined): boolean => about.kind === "node" || Boolean(messageFields?.includes("about"));

/** What goes out with a message for the thing it is about: the field, or on an older server the file to attach. */
export function aboutInput(about: MessageAbout | null | undefined, messageFields: readonly string[] | null | undefined): { about?: MessageAbout; attach?: string } {
  if (!about) return {};
  if (!messageFields?.includes("about")) return about.kind === "node" ? { attach: about.id } : {};
  const parts = (about.parts ?? []).flatMap((part) => partInput(part) ?? []).slice(0, MAX_PARTS);
  return { about: { kind: about.kind, id: about.id, ...(parts.length ? { parts } : {}) } };
}
