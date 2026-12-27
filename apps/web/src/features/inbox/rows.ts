import type { useNavigate } from "@tanstack/react-router";
import type { ComponentType } from "react";
import type { IconSvgElement } from "@otterflo/ui/lib/icons";
import { matchesShortcut, type ShortcutPlatform } from "@otterflo/ui/lib/shortcuts";
import type { OpenItem } from "@/shell/open-item";

/*
 * Rows other features put in the Inbox (W24): budgets, requests to go over them, and whatever
 * comes next. A feature defines a row kind (its rows, how one draws, where ↵ leads) and
 * ./row-registry.ts lists the kinds. The Inbox puts every row, its own and theirs, in one list by
 * time, newest first, with one selection and one set of keys: J and K (or ↓ ↑) move, ↵ opens,
 * and the selected row's own buttons answer it or mark it done. Plain data, so the list's rules
 * are tested without a browser.
 */

/** A row in the Inbox: a key unique across every kind, and when it entered the list (or left it, once handled). */
export interface InboxRow {
  key: string;
  at: string;
}

export type InboxNavigate = ReturnType<typeof useNavigate>;

/** Opens a task, a chat or a routine where it opens from the Inbox (shell/open-item.ts): its own activity. */
export type InboxOpenItem = (item: OpenItem) => void;

/** What a row kind lists: what needs the person, and what they handled. */
export interface InboxRows<T extends InboxRow> {
  loaded: boolean;
  needsYou: readonly T[];
  handled: readonly T[];
}

export interface InboxRowsOptions {
  /** What handled rows to load: today's, every one (Done), or none (the badge). */
  handled: "today" | "all" | null;
  /** The page is open: refresh more often. */
  live?: boolean;
}

/** What the Inbox hands one of a kind's rows. */
export interface InboxRowProps<T extends InboxRow> {
  item: T;
  /** The Inbox's one selection. A selected row that waits for an answer opens up, with its keys. */
  selected: boolean;
  /** Listed under Handled today (or Done). */
  handled: boolean;
  onSelect: () => void;
  /** ↵ and a double click: where the row leads (the kind's `open`). */
  onOpen: () => void;
  /** It left Needs you (answered, or marked done): the next row takes the selection. */
  onAnswered: () => void;
}

/**
 * A kind of row another feature adds to the Inbox. Its rows come from no agent, so they show
 * under All and Done (and its own "From" entry, if it has one), never under Approvals, To review
 * or an agent.
 */
export interface InboxRowKind<T extends InboxRow = InboxRow> {
  /** Stable id, such as `spend`. */
  id: string;
  /**
   * Where the side panel lists the kind under "From", beside the agents (`?from=<id>`), for
   * kinds that come from something people think of as a sender, such as Routines (W51).
   */
  from?: { id: string; label: string; icon: IconSvgElement };
  /** The kind's rows, as a hook. The registry calls every kind's hook on every render, in order. */
  useRows: (options: InboxRowsOptions) => InboxRows<T>;
  /** One row. It renders `role="listitem"` with `data-inbox-key` set to the row's key. */
  Row: ComponentType<InboxRowProps<T>>;
  /** Where ↵ leads from a row, if anywhere: a task, chat or routine through `openItem`, any other page with `navigate`. */
  open?: (item: T, navigate: InboxNavigate, openItem: InboxOpenItem) => void;
}

/** Keeps a kind's own row type inside it; the registry holds kinds of every row type. */
export function defineInboxRows<T extends InboxRow>(kind: InboxRowKind<T>): InboxRowKind {
  return kind as unknown as InboxRowKind;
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
