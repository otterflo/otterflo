import type { ComponentType } from "react";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import type { TagTone } from "@otterflo/ui/components/tag";
import { matchesShortcut, type ShortcutPlatform } from "@otterflo/ui/lib/shortcuts";
import type { AgentLogoProps } from "@/lib/agents";
import type { BoxAbout } from "@/features/chats/box-about";
import type { Target } from "@/lib/links";
import type { OpenItem } from "@/shell/open-item";

/*
 * What stands in the Inbox: an agent's cards, results to check, people who ask for something, budgets
 * and limits, and whatever comes next. A feature defines a kind (its rows, how one reads as a line,
 * the page of the open one) and ./row-registry.ts lists the kinds. The Inbox puts every row in one
 * list by time, newest first: the side panel shows the lines and the page the one that is open.
 * J and K (or ↓ ↑) move, ↵ opens where a row came from, and the open one's own buttons answer it.
 * Plain data, so the list's rules are tested without a browser.
 */

/** A row in the Inbox: a key unique across every kind, and when it entered the list (or left it, once handled). */
export interface InboxRow {
  key: string;
  at: string;
}

/** The picture at a row's left: an agent's face, a person's (their picture by their id, unless the item brings one), or an icon for what comes from no one. */
export type InboxFace = { agent: AgentLogoProps["agent"] } | { person: { name: string; userId?: string | null; picture?: string | null } } | { icon: ColorIconName };

/**
 * An item as one line, in plain data: the side panel draws it, and the page takes its words from
 * it. Made from the item itself, never from a guess.
 */
export interface InboxLine {
  face: InboxFace;
  /** What it asks or says: `Send "Your notes are back"?` */
  title: string;
  /** Who or what it comes from: "Otterflo", "Casey Reed", "Routines". */
  from: string;
  /** Its chat, task or place ("Exports email"). Once handled, how it ended ("You: Same price"). */
  note?: string | null;
  /** Said only when it is news: "Late", "Over budget"; once handled "Sent". That it waits is the list's heading. */
  tag?: { tone: TagTone; label: string } | null;
  /** The team folder it is about; null for the person's own. */
  teamId?: string | null;
  /** The chat it came from, when the reader can open it: it stands beside the item. */
  chatId?: string | null;
}

/** What a line needs that its item doesn't say. */
export interface InboxLineContext {
  viewerId: string;
  /** It was handled: the line says how it ended. */
  handled: boolean;
  /** The team folder of a task (by its code), a chat or a routine; null when it has none, or before the web knows. */
  teamOf: (of: { taskId?: string | null; chatId?: string | null; routineId?: string | null }) => string | null;
}

/** Where a place leads: a thing of the workspace, or any other page. */
export type InboxLead = { item: OpenItem } | { target: Target; search?: Record<string, unknown> };

/** Where an item came from or leads: ↵, a double click, the page's ··· and the button beside its answers. */
export type InboxPlace = {
  /** The button's words: "Open the task". */
  label: string;
} & InboxLead;

/** One of the places over the open item: where it came from, then what it is. */
export interface InboxCrumb {
  label: string;
  /** The picture before it: an icon, or the logo of an app. */
  icon?: ColorIconName | { provider: string; name: string };
  leads?: InboxLead;
}

/** What a row kind lists: what needs the person, and what they handled. */
export interface InboxRows<T extends InboxRow> {
  /** Everything that needs the person came, or won't. */
  loaded: boolean;
  /** The same for what they handled. */
  handledLoaded: boolean;
  needsYou: readonly T[];
  handled: readonly T[];
  /** The list didn't come, so the Inbox may be missing some: what they are ("Budgets"), and how to try again. */
  failed?: { what: string; retry: () => void } | null;
}

export interface InboxRowsOptions {
  /** What handled rows to load: the latest few (the side panel's Done), every one (See all), or none (the badge). */
  handled: "latest" | "all" | null;
  /** The page is open: refresh more often. */
  live?: boolean;
}

/** What the page hands the view of the open item. */
export interface InboxViewProps<T extends InboxRow> {
  item: T;
  line: InboxLine;
  /** It was answered, or ended by itself: the view says how, and offers no answer. */
  handled: boolean;
  /** The person answered it: the next waiting item opens. */
  onAnswered: () => void;
}

/** Why something asks at all, for the page's ···: an app account's rule, and where it is set. */
export interface InboxWhy {
  words: string;
  rules?: { label: string; target: Target; search?: Record<string, unknown> } | null;
}

/** Who items come from, for "From" in the side panel's menu (`?from=<id>`): an agent, or something such as Routines. */
export interface InboxSender {
  id: string;
  label: string;
  face: InboxFace;
}

/** A kind of row a feature adds to the Inbox. */
export interface InboxRowKind<T extends InboxRow = InboxRow> {
  /** Stable id, such as `spend`. */
  id: string;
  /** The kind's rows, as a hook. The registry calls every kind's hook on every render, in order. */
  useRows: (options: InboxRowsOptions) => InboxRows<T>;
  /** The item as one line in the side panel. */
  line: (item: T, context: InboxLineContext) => InboxLine;
  /** The places over the open item, the last one the item itself: "Your chat › Question". */
  crumbs: (item: T, line: InboxLine) => readonly InboxCrumb[];
  /** Where it leads, or null. */
  place?: (item: T) => InboxPlace | null;
  /** Who it comes from, when people would look for it by that. */
  sender?: (item: T) => InboxSender | null;
  why?: (item: T, viewer: { admin: boolean; id: string }) => InboxWhy | null;
  /** What a message written beside it is about. An agent's card is that only in the chat it came from. */
  about?: (item: T, line: InboxLine) => Pick<BoxAbout, "kind" | "id" | "label" | "placeholder"> | null;
  /** A yes to it goes out, so it is answered only once there was time to read it (./open-item.ts). */
  goesOut?: (item: T) => boolean;
  /** An agent asks this: what "Only approvals" keeps. */
  approval?: boolean;
  /** It holds other rows, by their keys: the cards of one lead's agents. They stand in it and not beside it. */
  holds?: (item: T, key: string) => boolean;
  /** The open item, filling the page. Loaded when the first one opens (./lazy-view.tsx), so the badge needs none of it. */
  View: ComponentType<InboxViewProps<T>> & { preload?: () => Promise<void> };
}

/** Keeps a kind's own row type inside it; the registry holds kinds of every row type. */
export function defineInboxRows<T extends InboxRow>(kind: InboxRowKind<T>): InboxRowKind {
  return kind as unknown as InboxRowKind;
}

/** The task or the chat a run came from, or null for neither. */
export function runPlace(from: { taskId?: string | null; chatId?: string | null; title?: string | null } | null | undefined): InboxPlace | null {
  if (from?.taskId) return { label: "Open the task", item: { kind: "task", id: from.taskId, title: from.title ?? null } };
  if (from?.chatId) return { label: "Open the chat", item: { kind: "chat", chat: { id: from.chatId, title: from.title ?? null } } };
  return null;
}

/** "You", or someone's first name, for how something ended. */
export function whoDid(by: { userId: string; name: string } | null | undefined, viewerId: string): string | null {
  if (!by) return null;
  return by.userId === viewerId ? "You" : by.name.trim().split(/\s+/)[0] || null;
}

const time = (at: string): number => {
  const value = Date.parse(at);
  return Number.isNaN(value) ? Number.NEGATIVE_INFINITY : value;
};

/**
 * Lists of rows as one, newest first, whatever kind each row is. A key seen before is left out.
 * Rows from the same moment keep the order they came in.
 */
export function mergeNewestFirst<T extends InboxRow>(...lists: ReadonlyArray<readonly T[]>): T[] {
  const seen = new Set<string>();
  const rows: T[] = [];
  for (const list of lists) {
    for (const row of list) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      rows.push(row);
    }
  }
  return rows.sort((a, b) => time(b.at) - time(a.at));
}

/** What a key does in the Inbox's list. Keys with a modifier belong to the selected row's buttons. */
export type InboxKey = "next" | "previous" | "open";

export function inboxKeyAction(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): InboxKey | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  if (event.key === "j" || event.key === "ArrowDown") return "next";
  if (event.key === "k" || event.key === "ArrowUp") return "previous";
  if (event.key === "Enter") return "open";
  return null;
}

/** How long a row that opened by itself shows before its keys answer it. */
export const READ_FIRST_MS = 1_000;

/** The keys that answer the selected row, whatever its kind. */
const ANSWER_KEYS = ["mod+enter", "alt+mod+enter", "mod+backspace"] as const;

/**
 * Whether a key would answer a row nobody can have read yet. When a row is answered or leaves,
 * the next one opens by itself (`openedAt`, null for one the person picked): a second press of
 * ⌘↵, or one meant for the row that just left, would send that one's email unread.
 */
export function answersUnread(
  event: Parameters<typeof matchesShortcut>[0] & Pick<KeyboardEvent, "timeStamp">,
  openedAt: number | null,
  platform: ShortcutPlatform,
): boolean {
  if (openedAt === null || event.timeStamp - openedAt >= READ_FIRST_MS) return false;
  return ANSWER_KEYS.some((keys) => matchesShortcut(event, keys, platform));
}

/**
 * The same for a click on one of a row's buttons, which stand where the last row's stood. The
 * second half of a double click is never an answer: its first half answered the row that was
 * there, or opened this one. (`detail` counts the clicks; a key that presses a button has none.)
 */
export function clickedUnread(click: Pick<MouseEvent, "detail" | "timeStamp">, openedAt: number | null): boolean {
  return click.detail > 1 || (click.detail === 1 && openedAt !== null && click.timeStamp - openedAt < READ_FIRST_MS);
}

/**
 * The row J or K moves to from `selectedKey`: the next or the previous one, whatever its kind,
 * staying put at either end. With nothing selected, the first row.
 */
export function moveSelection(rows: readonly InboxRow[], selectedKey: string | null, delta: number): string | null {
  if (rows.length === 0) return null;
  const index = selectedKey === null ? -1 : rows.findIndex((row) => row.key === selectedKey);
  const next = index === -1 ? 0 : Math.min(rows.length - 1, Math.max(0, index + delta));
  return rows[next]!.key;
}

/** Once the row `key` leaves Needs you: the waiting row after it, else the one before it, else none. */
export function selectionAfter(waiting: readonly InboxRow[], key: string): string | null {
  const index = waiting.findIndex((row) => row.key === key);
  if (index === -1) return waiting[0]?.key ?? null;
  return waiting[index + 1]?.key ?? waiting[index - 1]?.key ?? null;
}
