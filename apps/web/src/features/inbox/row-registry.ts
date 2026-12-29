import { cloudInboxRows } from "@/features/cloud/inbox-rows";
import { instructionsInboxRows } from "@/features/instructions/inbox-rows";
import { memoryInboxRowKind } from "@/features/memory/inbox-rows";
import { pluginRequestInboxRows } from "@/features/plugins/inbox-rows";
import { runPlaceInboxRows } from "@/features/run-locations/run-place-rows";
import { routineInboxRows } from "@/features/routines/inbox-rows";
import { sourceInboxRows } from "@/features/sources/inbox-rows";
import { spendInboxRows } from "@/features/spend/inbox-rows";
import { taskInboxRows } from "@/features/tasks/inbox-rows";
import { joinRequestInboxRows } from "@/features/workspaces/inbox-rows";
import { agentsInboxRows, mergeAllInboxRows } from "@/features/swarms/inbox-rows";
import { accessInboxRows } from "./access-rows";
import { approvalInboxRows } from "./approval-rows";
import { resultInboxRows } from "./result-rows";
import type { InboxRow, InboxRowKind, InboxRows, InboxRowsOptions } from "./rows";

/*
 * Every kind of item the Inbox has (./rows.ts): its own three, then what other features add. A feature
 * adds its kind here; the order doesn't matter, as the Inbox sorts every row by time.
 */
export const INBOX_ROW_KINDS: readonly InboxRowKind[] = [
  approvalInboxRows,
  resultInboxRows,
  taskInboxRows,
  accessInboxRows,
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

/** One kind with what it lists now. */
export interface KindRows {
  kind: InboxRowKind;
  rows: InboxRows<InboxRow>;
}

/** Every kind's rows. The list above never changes, so each kind's hook runs in the same order on every render. */
export const useKindRows = (options: InboxRowsOptions): KindRows[] => INBOX_ROW_KINDS.map((kind) => ({ kind, rows: kind.useRows(options) }));

/** Whether what agents ask is there. It is what the Inbox is for, so nothing of it shows before that. */
export const cardsCame = (kinds: readonly KindRows[]): boolean => kinds.every(({ kind, rows }) => !kind.approval || rows.loaded);

/** How many items need the person: the number on the Inbox in the left menu. Null until the agents' cards came. */
export function useInboxCount(): number | null {
  const kinds = useKindRows({ handled: null });
  return cardsCame(kinds) ? kinds.reduce((count, { rows }) => count + rows.needsYou.length, 0) : null;
}
