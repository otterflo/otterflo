import { Button } from "@otterflo/ui/components/button";
import { RunStatusIcon } from "@otterflo/ui/components/run-row";
import { toast } from "@otterflo/ui/components/sonner";
import { AlertCircleIcon, StopIcon } from "@otterflo/ui/lib/icons";
import { isMacRun, macPlanText } from "@/features/runners/macs";
import { runTime } from "@/lib/time";
import { clockTime, firstName } from "./format";
import { hiddenEndLead } from "./hidden-text";
import { TroubleLine } from "./run-end";
import { isRunActive, type RunState } from "./run-state";
import { Turn, TurnHead, type TurnPart } from "./turn";
import { useNow } from "./use-now";
import { useRunsStore } from "./use-runs";
import { costText, turnLine } from "./work-lines";

/**
 * Someone's run in a chat the reader isn't in, as an owner or an admin sees it: that it goes on or how it
 * ended, what it cost, and Stop. What it does stays with its person.
 */
export function HiddenRun({ run, agentId, agentName, personName, viewerId }: { run: RunState; agentId: string | null; agentName: string; personName: string; viewerId: string }) {
  const store = useRunsStore();
  const active = isRunActive(run);
  const status = run.status ?? run.run?.status ?? "queued";
  const clock = useNow(1_000, status === "running");
  const who = firstName(personName) || "its person";
  const startedAt = run.run?.startedAt ?? run.run?.createdAt ?? null;
  const line = status === "waiting_approval" ? { state: "waiting" as const, parts: [`Waiting for ${who}`] } : turnLine(run, [], viewerId, agentName);
  // While it goes on its cost isn't known yet.
  const cost = active ? null : isMacRun(run.run) ? macPlanText(run.run) : costText(run.run?.usage.costCents);
  const parts: TurnPart[] = [];
  if (status === "queued") {
    parts.push({
      key: "waits",
      node: (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <RunStatusIcon status="queued" />
          Queued, waiting for {agentName} to start
        </p>
      ),
    });
  }
  if (status === "failed" || status === "stopped") {
    parts.push({
      key: "end",
      node: (
        <TroubleLine icon={status === "failed" ? AlertCircleIcon : StopIcon} failed={status === "failed"}>
          {hiddenEndLead(status, null)}
        </TroubleLine>
      ),
    });
  }
  parts.push({
    key: "hidden",
    node: (
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
        <span className="min-w-0 wrap-anywhere">
          Only {who} can see what {agentName} {active ? "does" : "did"} here{cost ? ` · ${cost}` : null}
        </span>
        {active ? (
          <Button
            size="sm"
            variant="outline"
            loading={run.stopping}
            onClick={() =>
              void store.stop(run.runId).catch((error: unknown) => toast.error(`Couldn't stop ${agentName}`, { description: error instanceof Error ? error.message : "Try again." }))
            }
          >
            Stop
          </Button>
        ) : null}
      </div>
    ),
  });
  return (
    <Turn
      agent={{ harness: run.run?.agent.harness ?? agentId, name: agentName }}
      label={`${agentName} for ${who}`}
      head={line ? <TurnHead line={line} time={status === "running" ? runTime(startedAt, clock) : undefined} hint={clockTime(startedAt) || undefined} /> : null}
      live={status === "running"}
      parts={parts}
    />
  );
}
