import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, refreshEvery } from "@/features/inbox/use-inbox";
import { instructionsInboxQuery } from "./api";
import { instructionsCrumbs, instructionsLine, instructionsRows, type InstructionsRow } from "./model";

/*
 * Instructions in the Inbox (contracts/agents-anywhere.md, "Instructions"): an agent's or a person's
 * request to change the workspace's or a team's instructions, for the owners and admins, and what
 * became of it for who asked, until Done. The page of one is ./inbox-view.tsx.
 */

function useInstructionsRows(options: InboxRowsOptions): InboxRows<InstructionsRow> {
  const { workspace } = useActiveWorkspace();
  const open = useQuery({ ...instructionsInboxQuery(workspace.id, "open"), refetchInterval: refreshEvery(options, 15_000, 60_000), retry: false });
  const answered = useQuery({ ...instructionsInboxQuery(workspace.id, "handled"), enabled: options.handled !== null, refetchInterval: refreshEvery(options, 30_000, false), retry: false });
  const { needsYou, handled } = useMemo(() => instructionsRows(open.data ?? [], answered.data ?? []), [open.data, answered.data]);
  return { loaded: areLoaded(open), handledLoaded: areLoaded(answered), needsYou, handled, failed: failedToLoad("Changes to instructions", open, answered) };
}

/** Instructions' row kind in the Inbox (features/inbox/row-registry.ts). */
export const instructionsInboxRows = defineInboxRows<InstructionsRow>({
  id: "instructions",
  useRows: useInstructionsRows,
  line: instructionsLine,
  crumbs: instructionsCrumbs,
  // Where the layers and their history are.
  place: () => ({ label: "Open Agent instructions", target: at.settings("agents") }),
  View: lazyView(() => import("./inbox-view").then((module) => module.InstructionsView)),
});
