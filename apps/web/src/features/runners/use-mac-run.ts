import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { canFinishInCloud, cloudCostText, MAC_AGENT_ID, macOfRun, macPlanText, macWait, type MacWait, type RunSandboxRef } from "./macs";
import { useFinishInCloud, useMyMacs } from "./macs-api";

/** The API's own words for a refusal, or a plain fallback. */
function errorMessage(error: unknown, fallback: string): string {
  if (isApiError(error)) return error.message || fallback;
  return error instanceof Error && error.message ? error.message : fallback;
}

/** What a run card needs to show a run on someone's Mac (W119). */
export interface MacRunView {
  /** The Mac the run went to, or null for any other run. */
  mac: { runnerId: string | null; name: string } | null;
  /** While the run waits for the person's own Mac; null otherwise, and for anyone else. */
  wait: MacWait | null;
  /** "Finish in Otterflo cloud" and "Wait" show. */
  choice: boolean;
  onFinishInCloud: () => void;
  finishing: boolean;
  onWait: () => void;
  cloudCost: string;
  /** What the run costs instead of money: "Your Claude plan", "Your OpenAI API key", as the API fixed it at start. */
  planCost: string;
}

/**
 * A run on a Mac, for the task's and the chat's run cards: who sees the Mac's state (its own
 * person: only they list their Macs), whether the run waits for it, and W119's choice.
 */
export function useMacRun(
  run: { id: string; sandbox?: RunSandboxRef | null; startedBy?: { userId: string } | null; agent?: { id: string } | null } | null | undefined,
  status: string | null | undefined,
  viewerId: string,
  steps: number,
): MacRunView {
  const { workspace } = useActiveWorkspace();
  const mac = macOfRun(run);
  const mine = Boolean(mac) && run?.startedBy?.userId === viewerId;
  const { macs } = useMyMacs(workspace.id, { enabled: mine });
  const myMac = mine && mac?.runnerId ? (macs.find((candidate) => candidate.id === mac.runnerId) ?? null) : null;
  const wait = macWait({ status }, myMac, steps);
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), enabled: Boolean(wait), staleTime: 60_000, retry: false });
  // The run's own agent: the cloud must be able to run it (Codex isn't verified there yet, and
  // Antigravity runs only on the Mac).
  const agentId = run?.agent?.id ?? MAC_AGENT_ID;
  const cloudAgent = agents.data?.find((agent) => agent.id === agentId) ?? null;
  const [waiting, setWaiting] = useState(false);
  const finish = useFinishInCloud(workspace.id);
  const choice =
    Boolean(wait) && !waiting && canFinishInCloud({ viewerId, startedBy: run?.startedBy?.userId ?? "", mac: myMac, cloudAgent, agentId });
  return {
    mac,
    wait,
    choice,
    onFinishInCloud: () => {
      if (!run) return;
      finish.mutate(run.id, {
        onError: (error) => toast.error("Couldn't finish it in Otterflo cloud", { description: errorMessage(error, "Try again in a moment.") }),
      });
    },
    finishing: finish.isPending,
    onWait: () => setWaiting(true),
    cloudCost: cloudCostText(workspace.name),
    planCost: macPlanText(run),
  };
}
