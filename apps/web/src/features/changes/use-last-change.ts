import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { fileTextQuery, sheetRowsQuery, versionsQuery } from "@/features/files/content";
import { fileKind, isSheetKind } from "@/features/files/file-kinds";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { TreeNode } from "@/lib/tree/tree-state";
import { ifReadable } from "./if-readable";
import type { LastChange } from "./last-change";

export type { LastChange };

const DAY = 24 * 60 * 60_000;
/** Two computers' clocks can be this far apart. */
const CLOCK_DRIFT = 10 * 60_000;

/** When it was, after who did it: "at 8:49 AM" today, "on Sunday at 4:40 PM" in the last week, "on December 3". */
function whenSaid(iso: string, now: Date): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const dayOf = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
  const days = then.getTime() - now.getTime() < CLOCK_DRIFT ? Math.max(0, dayOf(now) - dayOf(then)) : dayOf(now) - dayOf(then);
  // There is a narrow space before AM and PM that nobody types.
  const time = then.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  if (days === 0) return ` at ${time}`;
  if (days > 0 && days < 7) return ` on ${then.toLocaleDateString("en-US", { weekday: "long" })} at ${time}`;
  return ` on ${then.toLocaleDateString("en-US", { month: "long", day: "numeric", ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })}`;
}

/** What the bar says when it is pointed at or read aloud: "Changed by Otterflo at 8:49 AM". */
export function lastChangeLabel({ by, at }: Pick<LastChange, "by" | "at">, now: Date): string {
  return `Changed by ${by.agent?.name ?? (by.name.trim() || "someone")}${whenSaid(at, now)}`;
}

export const lastChangeKey = (workspaceId: string, nodeId: string, version: number) => ["changes", workspaceId, "last", nodeId, version] as const;

/** What changed last, with the words of its bar. */
export type LabeledChange = LastChange & { label: string };

/**
 * What changed last in the file that is open, for the bar beside it: which lines, or which rows of
 * a sheet, and the bar's label. Null while that isn't known, and when there is no bar: it was the
 * reader's own typing, the file is new, or it is a picture, a PDF or a design.
 *
 * `isDraft`: there are words here that aren't saved, so the lines are others than the ones that
 * were compared. Once they are, they are the reader's own.
 */
export function useLastChange(node: TreeNode | undefined, { isDraft = false }: { isDraft?: boolean } = {}): LabeledChange | null {
  const { change } = useLastChangeRead(node);
  return isDraft ? null : change;
}

/** The same, for a view that keeps its bars where they are while a newer change `isReading`. */
export function useLastChangeRead(node: TreeNode | undefined): { change: LabeledChange | null; isReading: boolean } {
  const { me, workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const queryClient = useQueryClient();
  const kind = node?.kind === "file" ? fileKind(node.name, node.mediaType) : "other";
  const isSheet = isSheetKind(kind);
  const [nodeId, version] = [node?.id ?? "", node?.version ?? 0];

  // Whoever types saves every few seconds, and none of that needs to be looked up. But a file last
  // touched by the reader when it opens may only have got a new name from them.
  const [opened, setOpened] = useState({ nodeId, version });
  if (opened.nodeId !== nodeId) setOpened({ nodeId, version });
  const isOwn = node?.updatedBy.userId === me.user.id && !node.updatedBy.agent && version !== opened.version;

  const isMarked = session !== null && version > 1 && !isOwn && (isSheet || kind === "markdown" || kind === "text");
  const { data, isPending } = useQuery({
    queryKey: lastChangeKey(workspace.id, nodeId, version),
    queryFn: async () => {
      const { readLastChange } = await import("./last-change");
      const storage = session!.storage;
      return readLastChange(
        {
          versions: () => ifReadable(queryClient.fetchQuery(versionsQuery(storage, workspace.id, nodeId, version))),
          text: (at) => ifReadable(queryClient.fetchQuery(fileTextQuery(storage, workspace.id, nodeId, at)).then(({ text }) => text)),
          rows: (at) => ifReadable(queryClient.fetchQuery(sheetRowsQuery(storage, workspace.id, nodeId, at, kind))),
        },
        { isSheet, me: me.user.id },
      );
    },
    enabled: isMarked,
    staleTime: Infinity,
    retry: false,
  });

  const change = data ?? null;
  const label = change && lastChangeLabel(change, new Date());
  const isReading = isMarked && isPending;
  return useMemo(() => ({ change: change && { ...change, label: label! }, isReading }), [change, label, isReading]);
}
