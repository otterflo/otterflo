import { useEffect, useMemo, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isRunActive } from "@/features/chats/run-state";
import { useRun, useRunsStore } from "@/features/chats/use-runs";
import { subscribeDesignEvents } from "../comments/design-events";
import { agentTargets, bannerText, parseDesignEvent, recentRuns, reduceActivity, type ActivityState, type RunActivity } from "./activity-state";

/*
 * Agents at work in an open design (W106), from its activity stream. The stream's connection is
 * the one the comments panel uses too (comments/design-events.ts), so a design has one.
 */

export interface DesignActivity {
  /** Runs that did something in the last 30 s and haven't ended, newest first. */
  runs: RunActivity[];
  banner: string | null;
  targets: ReturnType<typeof agentTargets>;
  /** Stop for the newest run: cancels it (contracts/agent-runs.md). */
  stop: (() => void) | null;
  stopping: boolean;
}

export function useDesignActivity(nodeId: string): DesignActivity {
  const { workspace } = useActiveWorkspace();
  const [state, setState] = useState<ActivityState>(new Map());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setState(new Map());
    return subscribeDesignEvents(workspace.id, nodeId, (raw) => {
      const event = parseDesignEvent(JSON.stringify(raw));
      if (event?.type !== "design.activity") return;
      setState((current) => reduceActivity(current, event));
      setNow(Date.now());
    });
  }, [workspace.id, nodeId]);

  const recent = useMemo(() => recentRuns(state, now), [state, now]);
  // While a run is recent, look again every few seconds so the banner goes after 30 s of quiet.
  useEffect(() => {
    if (recent.length === 0) return;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [recent.length]);

  const newest = recent[0] ?? null;
  const run = useRun(newest?.runId ?? null, { follow: true, enabled: Boolean(newest?.runId) });
  const store = useRunsStore();
  const ended = Boolean(newest?.runId && run.runId === newest.runId && (run.ended || (run.status !== null && !isRunActive(run))));
  const runs = useMemo(() => recent.filter((each) => !(ended && each.key === newest?.key)), [recent, ended, newest?.key]);

  return {
    runs,
    banner: bannerText(runs),
    targets: agentTargets(runs),
    stop:
      newest?.runId && !ended
        ? () => {
            void store
              .stop(newest.runId!)
              .then(() => toast("Stopped the agent"))
              .catch((error: unknown) => toast.error("Couldn't stop the agent", { description: error instanceof Error ? error.message : undefined }));
          }
        : null,
    stopping: Boolean(run.stopping),
  };
}
