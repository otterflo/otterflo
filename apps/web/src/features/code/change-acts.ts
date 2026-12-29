import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { isApiError } from "@/lib/http/errors";
import { useRefresh, usePullScope, useSetPage } from "@/features/github/pull/context";
import { mainMethod, pickedMethod, rememberMethod } from "@/features/github/pull/format";
import type { MergeMethod, PullFixAnswer } from "@/features/github/pull/types";
import { runKeys } from "@/features/runs/api";
import { readChangesNow } from "./use-changes";

/*
 * What can be done with a pull request as a whole, one thing at a time: its button, its menu and the line
 * that says what went wrong all read this. Review comments and reviews have their own (./review.tsx).
 */

export type ChangeWrite = "merge" | "auto_merge" | "stop_auto_merge" | "update_branch" | "close" | "reopen" | "fix_conflicts" | "fix_check";

interface Sent {
  act: ChangeWrite;
  /** `fix_check`: which one. */
  check?: string;
  /** Through Otterflo's own GitHub app, after GitHub refused it as the person. */
  prefer?: "app";
}

/** A refusal's button: "Merge through Otterflo's app". */
const NAMES: Record<ChangeWrite, string> = {
  merge: "Merge",
  auto_merge: "Turn it on",
  stop_auto_merge: "Cancel",
  update_branch: "Update",
  close: "Close",
  reopen: "Reopen",
  fix_conflicts: "Fix",
  fix_check: "Fix",
};

export interface ChangeActs {
  /** How it merges: the way picked last for this repository on this device, while the repository still allows it. */
  method: MergeMethod | null;
  setMethod: (method: MergeMethod) => void;
  run: (act: ChangeWrite, options?: { check?: string }) => void;
  /** What is on its way. Nothing else can go until it is there. */
  going: Sent | null;
  /** What was refused last, until the next try. `throughApp` is there to try again as Otterflo's app. */
  refused: { error: unknown; name: string; throughApp: () => void } | null;
}

/**
 * For parts inside a `PullScope`. Call it once for a page and hand it down, so its button and its menu know
 * of each other. `yes` answers an agent that waits for exactly this merge, and merges with that.
 */
export function useChangeActs(yes: (() => Promise<void>) | null = null): ChangeActs {
  const { api, where, page } = usePullScope();
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  const setPage = useSetPage();
  const { mountId, number } = where;
  const { methods } = page.merge;
  const [picked, setPicked] = useState<MergeMethod | null>(null);
  const method = picked && methods.includes(picked) ? picked : mainMethod(mountId, methods);

  const write = useMutation({
    mutationFn: async ({ act, check, prefer }: Sent) => {
      const as = prefer ? { prefer } : {};
      switch (act) {
        case "merge":
          // An agent's question has no way of merging in it: one that was picked goes the page's own way, and the question closes by itself.
          if (yes && !prefer && !pickedMethod(mountId, methods)) await yes();
          else await api.merge(mountId, number, { method: method!, sha: page.headSha, ...as });
          refresh(["header", "merge", "timeline"]);
          readChangesNow(queryClient, where.workspaceId);
          toast.success("Merged");
          return;
        case "auto_merge":
        case "stop_auto_merge": {
          const { autoMerge } = act === "auto_merge" ? await api.autoMergeOn(mountId, number, { method: method!, sha: page.headSha, ...as }) : await api.autoMergeOff(mountId, number, as);
          setPage({ ...page, merge: { ...page.merge, autoMerge } });
          refresh(["merge", "timeline"]);
          return;
        }
        case "update_branch":
          await api.updateBranch(mountId, number, { sha: page.headSha, ...as });
          toast.success(`Bringing in what is new in ${page.baseBranch}`);
          refresh(["header", "files", "merge", "timeline", "checks"]);
          return;
        case "close":
        case "reopen":
          setPage(await api.update(mountId, number, { state: act === "close" ? "closed" : "open", ...as }));
          refresh(["timeline"]);
          readChangesNow(queryClient, where.workspaceId);
          return;
        case "fix_conflicts":
        case "fix_check": {
          const answer = await api.fix(mountId, number, act === "fix_conflicts" ? { kind: "conflicts" } : { kind: "check", check });
          toast.success(fixWords(answer, page.madeBy?.agent?.name));
          // The run it started, or the one that got the message, is at work now: the page shows it at once.
          void queryClient.invalidateQueries({ queryKey: runKeys.running(where.workspaceId) });
          return;
        }
      }
    },
    onError: (error) => {
      // Somebody pushed, merged or answered since the page was read: read it again, so the next try is about what is there.
      if (isApiError(error) && error.status === 409) refresh(["header", "files", "merge", "timeline"]);
    },
  });

  return {
    method,
    setMethod: (next) => {
      rememberMethod(mountId, next);
      setPicked(next);
    },
    run: (act, options) => write.mutate({ act, check: options?.check }),
    going: write.isPending ? write.variables : null,
    refused: write.isError ? { error: write.error, name: NAMES[write.variables.act], throughApp: () => write.mutate({ ...write.variables, prefer: "app" }) } : null,
  };
}

/** Who fixes it, where the page may say: "Otterflo goes on with ACME-142". */
export function fixWords({ delivered, taskId }: Pick<PullFixAnswer, "delivered" | "taskId">, agent = "Otterflo"): string {
  // An agent at work gets it as a message, and reads it when its step ends.
  if (delivered === "message") return `${agent} has your message`;
  return taskId ? `${agent} goes on with ${taskId}` : `${agent} started on it`;
}
