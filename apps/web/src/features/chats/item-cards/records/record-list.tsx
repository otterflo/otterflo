import { createContext, useContext, useState, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { type OpenRows, useOpenRows } from "./open-state";

/*
 * A list of records in a chat answer: one card, a row for each (./record-row.tsx), each opening in
 * place. The card keeps which rows are open (./open-state.ts), and its rows know how wide it is.
 */

const RecordListContext = createContext<OpenRows | null>(null);

export interface RecordListProps {
  /** Where its open rows are kept (./open-state.ts, recordListKey); null keeps them for this page only. */
  stateKey: string | null;
  /** Rows start open until the person closes them: an answer with one record row. */
  openByDefault?: boolean;
  /** RecordRow elements (each an `li`). */
  children: ReactNode;
  className?: string;
  "aria-label"?: string;
}

/** The card: a hairline between its rows. */
export function RecordList({ stateKey, openByDefault = false, children, className, "aria-label": label }: RecordListProps) {
  const rows = useOpenRows(stateKey, openByDefault);
  return (
    <RecordListContext value={rows}>
      <ul
        data-record-list=""
        aria-label={label}
        className={cn(
          "group/records @container/records m-0 flex w-full min-w-0 list-none flex-col overflow-hidden rounded-lg border border-line-raised p-0 text-foreground [&>li+li]:border-t [&>li+li]:border-line-subtle",
          className,
        )}
      >
        {children}
      </ul>
    </RecordListContext>
  );
}

/** Whether a row is open, and how to open or close it: its list's, or its own outside one. */
export function useRecordOpen(rowId: string): [boolean, (open: boolean) => void] {
  const list = useContext(RecordListContext);
  const [own, setOwn] = useState(false);
  if (!list) return [own, setOwn];
  return [list.isOpen(rowId), (open) => list.setOpen(rowId, open)];
}
