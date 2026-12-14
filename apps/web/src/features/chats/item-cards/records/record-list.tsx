import { createContext, useContext, useState, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { type OpenRows, useOpenRows } from "./open-state";

/*
 * A list of records in a chat answer (Paper "Chat · Record cards library", 01–05): one card, a
 * 38px row per record (./record-row.tsx), each opening in place. The card keeps which rows are open
 * (./open-state.ts). Shared: plugin records and any other list of records draw with it.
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

/** The card: a bordered list, a hairline between rows, on the theme's card color. */
export function RecordList({ stateKey, openByDefault = false, children, className, "aria-label": label }: RecordListProps) {
  const rows = useOpenRows(stateKey, openByDefault);
  return (
    <RecordListContext value={rows}>
      <ul
        data-record-list=""
        aria-label={label}
        className={cn(
          "m-0 flex w-full list-none flex-col overflow-hidden rounded-[10px] border border-border bg-card p-0 text-foreground [&>li+li]:border-t [&>li+li]:border-border",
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
