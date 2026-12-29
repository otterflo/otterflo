import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { FactList } from "@otterflo/ui/components/fact-list";
import { Face } from "@otterflo/ui/components/face";
import { FoldRow } from "@otterflo/ui/components/fold-row";
import { AgentLogo } from "@/lib/agents";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { effortLabels } from "@/lib/effort";
import { at } from "@/lib/links";
import { dayTitle } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { firstName } from "@/features/chats/format";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { currentMonth, formatCents, monthLabel } from "@/features/spend/money";
import { modelLabel } from "@/features/tasks/format";
import { runModeLabels } from "@/features/tasks/picker-state";
import { resetsAt } from "./api";
import { checkerLine } from "./lanes";
import { noRunsLeft } from "./next-run";
import type { Routine } from "./types";
import { useNames } from "./use-names";
import { useRoutineChat } from "./use-routines";

/** Who its runs are charged to: "Blake, Development and Acme". `owner` is what to call its owner. */
export function whoPays({ action, lanes, folder }: { action: Pick<Routine["action"], "kind">; lanes: readonly unknown[]; folder: Pick<Routine["folder"], "path"> }, owner: string, workspace: string): string {
  if (lanes.length) return `${owner}, each lane’s team folder and ${workspace}`;
  // A project's tasks count for the team folder it is in.
  return action.kind === "task" ? `${owner}, ${folder.path.split("/")[1]} and ${workspace}` : `${owner} and ${workspace}`;
}

/** Everything else there is to know about a routine: out of the way until somebody asks. */
export function Details({ routine }: { routine: Routine }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col">
      <FoldRow label="Details" open={open} onToggle={() => setOpen(!open)} className="-mx-2 self-start pr-3" />
      {open ? <Facts routine={routine} /> : null}
    </div>
  );
}

function Facts({ routine }: { routine: Routine }) {
  const { me, workspace } = useActiveWorkspace();
  const names = useNames(routine, true);
  const now = useNow(60_000);
  const agent = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false }).data?.find(({ id }) => id === routine.agent.id) ?? { id: routine.agent.id };
  const picture = useQuery(membersQuery(workspace.id)).data?.find(({ userId }) => userId === routine.owner.userId)?.image;
  const mine = routine.owner.userId === me.user.id;
  const ownerLeft = routine.pausedReason === "owner_left";
  const { budget, limits, lanes, month } = routine;
  const each = lanes.length ? "a lane" : "a run";
  const most = [budget.maxCostCents !== null ? `${formatCents(budget.maxCostCents)} ${each}` : null, budget.maxMinutes !== null ? `${budget.maxMinutes} ${budget.maxMinutes === 1 ? "minute" : "minutes"}` : null].filter(Boolean).join(", ");

  const rows: ReadonlyArray<{ label: string; value: ReactNode }> = [
    {
      label: "Works for",
      value: (
        <Inline icon={<Face aria-hidden name={routine.owner.name} picture={picture} size={20} />}>
          {routine.owner.name}
          {ownerLeft ? <Quiet>, who left</Quiet> : mine ? <Quiet>, you</Quiet> : null}
        </Inline>
      ),
    },
    {
      label: "Agent",
      value: (
        <Inline icon={<AgentLogo agent={agent} size={16} />}>
          {routine.agent.name}
          <Quiet>
            , {modelLabel(routine.agent.model.id)}
            {routine.agent.effort ? `, ${effortLabels[routine.agent.effort].toLowerCase()} effort` : null}
          </Quiet>
        </Inline>
      ),
    },
    { label: "Runs on", value: names.place(routine.agent.where ?? null) },
    { label: "Mode", value: `${runModeLabels[routine.mode] ?? routine.mode}${routine.planFirst ? ", plans first" : ""}` },
    { label: "Each run", value: <EachRun routine={routine} /> },
    { label: "Who checks it", value: checkerLine(routine.keeper, me.user.id) },
    { label: "Runs today", value: `${routine.runsToday} of ${limits.maxRunsPerDay}${noRunsLeft(routine) ? `, more from ${resetsAt(now)}` : ""}` },
    { label: "At most", value: most || "What the workspace allows a run" },
    { label: "Agents it may start", value: limits.maxHelpers ? `${limits.maxHelpers} each run` : null },
    {
      label: monthLabel(currentMonth()),
      value: month ? (
        <>
          {month.runs} {month.runs === 1 ? "run" : "runs"}
          {month.costCents !== null ? `, ${formatCents(month.costCents)}` : null}
          {month.runs ? <Quiet>, charged to {whoPays(routine, mine ? "you" : firstName(routine.owner.name), workspace.name)}</Quiet> : null}
        </>
      ) : null,
    },
    { label: "Made", value: `${dayTitle(routine.createdAt, now)}, in ${names.folder(routine.folder)}` },
    { label: "Description", value: routine.description },
  ];
  return <FactList rows={rows} className="pt-2 pb-1" />;
}

const Quiet = ({ children }: { children: ReactNode }) => <span className="text-muted-foreground">{children}</span>;

const Inline = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <span className="flex min-w-0 items-start gap-1.5">
    <span className="flex h-5 shrink-0 items-center">{icon}</span>
    <span className="min-w-0 self-baseline">{children}</span>
  </span>
);

function EachRun({ routine }: { routine: Routine }) {
  const chatId = useRoutineChat()(routine);
  if (routine.action.kind === "task") {
    return routine.lanes.length ? `Makes a task in the folder of each of its ${routine.lanes.length} lanes, ${routine.limits.maxLanesAtOnce} at once` : "Makes a task and starts it, one run at a time";
  }
  return chatId ? (
    <>
      Writes in{" "}
      <Link {...at.chat({ id: chatId, title: routine.name })} className="text-link outline-none hover:underline focus-visible:underline">
        its chat
      </Link>
      , one run at a time
    </>
  ) : (
    `Writes in ${routine.owner.name}’s chat, one run at a time`
  );
}
