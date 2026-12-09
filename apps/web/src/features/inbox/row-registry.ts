import { cloudInboxRows } from "@/features/cloud/inbox-rows";
import { instructionsInboxRows } from "@/features/instructions/inbox-rows";
import { memoryInboxRowKind } from "@/features/memory/inbox-rows";
import { pluginRequestInboxRows } from "@/features/plugins/inbox-rows";
import { runPlaceInboxRows } from "@/features/run-locations/run-place-rows";
import { routineInboxRows } from "@/features/routines/inbox-rows";
import { sourceInboxRows } from "@/features/sources/inbox-rows";
import { spendInboxRows } from "@/features/spend/inbox-rows";
import { joinRequestInboxRows } from "@/features/workspaces/inbox-rows";
import { agentsInboxRows, mergeAllInboxRows } from "@/features/swarms/inbox-rows";
import type { InboxRow, InboxRowKind, InboxRowsOptions } from "./rows";

/*
 * The row kinds other features add to the Inbox (./rows.ts). A feature adds its kind here; the
 * order doesn't matter, as the Inbox sorts every row by time.
 */
export const INBOX_ROW_KINDS: readonly InboxRowKind[] = [
  spendInboxRows,
  joinRequestInboxRows,
  routineInboxRows,
  sourceInboxRows,
  cloudInboxRows,
  runPlaceInboxRows,
  instructionsInboxRows,
  memoryInboxRowKind,
  pluginRequestInboxRows,
  agentsInboxRows,
  mergeAllInboxRows,
];

/** A row of a registered kind, with the kind that draws it. */
export interface RegisteredRow extends InboxRow {
  kind: InboxRowKind;
  item: InboxRow;
}

const withKind = (kind: InboxRowKind, rows: readonly InboxRow[]): RegisteredRow[] =>
  rows.map((item) => ({ key: item.key, at: item.at, kind, item }));

/** Every registered kind's rows: what needs the person, and what they handled. */
export function useRegisteredRows(options: InboxRowsOptions): { loaded: boolean; needsYou: RegisteredRow[]; handled: RegisteredRow[] } {
  // The list above never changes, so each kind's hook runs in the same order on every render.
  const results = INBOX_ROW_KINDS.map((kind) => ({ kind, rows: kind.useRows(options) }));
  return {
    loaded: results.every((result) => result.rows.loaded),
    needsYou: results.flatMap((result) => withKind(result.kind, result.rows.needsYou)),
    handled: results.flatMap((result) => withKind(result.kind, result.rows.handled)),
  };
}

/** How many registered rows need the person: for the Inbox's badge and its All count. */
export function useRegisteredInboxCount(): number {
  return useRegisteredRows({ handled: null }).needsYou.length;
}
