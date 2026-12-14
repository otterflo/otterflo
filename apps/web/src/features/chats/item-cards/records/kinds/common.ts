import type { ReactNode } from "react";
import type { Team } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";

/*
 * What every kind's record row takes (./*-row.tsx), and the small helpers they share. Every row
 * reads its record with the record's own screen's query, once (../../item-resolve.tsx, ONCE), and
 * acts as the person: the API and the tree show them only what they may see.
 */

export interface RecordKindProps {
  /** The row's id in its list, for its open state. */
  rowId: string;
  /** The agent's note about it: the rest of its list item, drawn with the answer's Markdown parts. */
  note?: ReactNode;
  /** What shows when it isn't a record the person can see: the link as written (RecordRowWritten). */
  fallback: ReactNode;
}

/** The API said the record is there and the person may not see it (403). */
export const isForbidden = (error: unknown) => isApiError(error) && error.status === 403;

/** The team whose prefix a task key has (`FIN-4` → Finance), from the teams list. */
export function teamOfKey(key: string, teams: readonly Pick<Team, "key" | "name">[] | undefined): string | null {
  const prefix = key.split("-")[0]?.toUpperCase();
  return teams?.find((team) => team.key.toUpperCase() === prefix)?.name ?? null;
}

/** Facts joined for a muted line, those that are set. */
export const joinFacts = (...facts: Array<string | null | undefined | false>) => facts.filter(Boolean).join(" · ") || null;
