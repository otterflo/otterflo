import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, refreshEvery } from "@/features/inbox/use-inbox";
import { memoryInboxQuery } from "./api";
import { memoryCrumbs, memoryInboxRows, memoryLine, type MemoryInboxRow } from "./rows";

/*
 * Memory in the Inbox (contracts/memory.md, "Suggested by Otterflo"): under Ask first, each fact that
 * waits for someone's Add is a `memory_suggestion` row, "Remember for Fernway?". It leaves when
 * anyone answers it. The page of one is ./inbox-view.tsx.
 */

const NONE: readonly MemoryInboxRow[] = [];

function useMemoryRows(options: InboxRowsOptions): InboxRows<MemoryInboxRow> {
  const { workspace } = useActiveWorkspace();
  const open = useQuery({ ...memoryInboxQuery(workspace.id), refetchInterval: refreshEvery(options, 15_000, 60_000), retry: false });
  const needsYou = useMemo(() => memoryInboxRows(open.data), [open.data]);
  return { loaded: areLoaded(open), handledLoaded: true, needsYou, handled: NONE, failed: failedToLoad("What to remember", open) };
}

/** Memory's row kind in the Inbox (features/inbox/row-registry.ts). */
export const memoryInboxRowKind = defineInboxRows<MemoryInboxRow>({
  id: "memory",
  useRows: useMemoryRows,
  line: memoryLine,
  crumbs: memoryCrumbs,
  place: () => ({ label: "Open the Guide", target: at.guide() }),
  View: lazyView(() => import("./inbox-view").then((module) => module.MemoryView)),
});
