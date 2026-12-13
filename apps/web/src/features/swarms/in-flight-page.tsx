import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import {
  AirplaneTakeOff01Icon,
  CloudIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
  LaptopIcon,
  ServerStack01Icon,
  ViewIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useOpenItem } from "@/shell/use-open-item";
import { approvalLabel } from "@/features/chats/approval-text";
import { timeAgo } from "@/features/chats/format";
import type { Approval } from "@/features/chats/run-types";
import { inboxApprovalsQuery } from "@/features/inbox/use-inbox";
import { useRunsStore } from "@/features/chats/use-runs";
import { runningQuery, type ActiveRunEntry } from "@/features/runs/api";
import { useRunStates } from "@/features/runs/use-running";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { AgentRow } from "./agents-card";
import { inFlightQuery, swarmKeys } from "./api";
import { inFlightSections, runsByPlace, type InFlightSections, type PlaceGroup } from "./group";
import { leadsProgress, liveLeads, liveRuns } from "./in-flight-live";
import { isHiddenHelper, type Helper, type InFlightLead, type InFlightPullRequest } from "./types";
import { goingCount, needsYouCount, needsYouText, placesLine, poolLine, waitingLine } from "./words";
import { WindowControlsSlot, windowDragRegion, useLeadingPadding } from "@/shell/window-chrome";
import { LeadingPanelToggle } from "@/shell/side-panel-header";

/*
 * In flight ("In flight"): one page per person, beside the Inbox, with everything their agents
 * are carrying across chats, tasks and places. Every open card, oldest first; each lead with the
 * subagents it started, their states, the pool spent and where each runs; every open pull request
 * from their conversations, with its checks, its watch and where it came from; and the runs going
 * now, by place. Browse pages fill the width.
 */

type LogoFor = (agentId: string) => AgentLogoProps["agent"];

function SectionHeader({ title, count, aside }: { title: string; count: number; aside?: ReactNode }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-sidebar pr-3 pl-4">
      <span className="text-sm font-semibold text-foreground">{title}</span>
      <span className="text-sm text-muted-foreground tabular-nums">{count}</span>
      {aside ? <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{aside}</span> : null}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="border-b border-border px-4 py-3 text-xs text-muted-foreground">{children}</p>;
}

function CardRow({ card, logoFor, onOpen }: { card: Approval; logoFor: LogoFor; onOpen: (card: Approval) => void }) {
  const agentId = card.run?.agent.id ?? card.agent?.id ?? "";
  const agentName = card.run ? agentDisplayName({ id: agentId, name: card.run.agent.name }) : (card.agent?.name ?? "An agent");
  const where = card.run?.taskId ?? (card.lead?.title ? `for ${agentDisplayName(card.lead.agent)}` : null);
  return (
    <li className="flex h-11 items-center gap-3 border-b border-border px-4">
      <AgentLogo agent={logoFor(agentId)} size={20} builtInMark="sparkle" />
      <button type="button" onClick={() => onOpen(card)} className="min-w-0 flex-1 truncate text-left text-sm text-foreground outline-none hover:underline focus-visible:underline">
        {approvalLabel(card)}
      </button>
      <span className="max-w-[30%] shrink-0 truncate text-xs text-muted-foreground">{[agentName, where].filter(Boolean).join(" · ")}</span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{timeAgo(card.createdAt)}</span>
    </li>
  );
}

function LeadBlock({ lead, logoFor, viewerName, onOpenLead, onOpenTask }: { lead: InFlightLead; logoFor: LogoFor; viewerName: string | null; onOpenLead: (lead: InFlightLead) => void; onOpenTask: (row: Helper) => void }) {
  const going = goingCount(lead.helpers);
  const needsYou = needsYouText(needsYouCount(lead.helpers));
  const pool = lead.run.budget && lead.spent ? poolLine({ spentCents: lead.spent.costCents, maxCostCents: lead.run.budget.maxCostCents, spentMinutes: lead.spent.minutes, maxMinutes: lead.run.budget.maxMinutes }) : null;
  const waiting = lead.run.status === "waiting_helpers" && going > 0 ? waitingLine(going, lead.helpers.length) : null;
  const name = agentDisplayName(lead.run.agent);
  return (
    <li className="flex flex-col border-b border-border">
      <div className="flex h-10 items-center gap-2.5 px-4">
        <HalftoneSea state={going > 0 ? "working" : "done"} size="row" />
        <button type="button" onClick={() => onOpenLead(lead)} className="min-w-24 flex-1 truncate text-left text-sm font-semibold text-foreground outline-none hover:underline focus-visible:underline">
          {name}
          {lead.run.title ? <span className="font-normal text-muted-foreground"> · {lead.run.title}</span> : null}
          {lead.device ? <span className="font-normal text-muted-foreground"> on {lead.device}</span> : null}
        </button>
        {needsYou ? <span className="shrink-0 text-xs font-medium text-warning">{needsYou}</span> : null}
        <span className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">{[waiting, pool].filter(Boolean).join(" · ")}</span>
      </div>
      <ul className="mx-4 mb-3 flex flex-col overflow-hidden rounded-lg border border-border">
        {lead.helpers.map((row) => (
          <AgentRow
            key={isHiddenHelper(row) ? row.key : row.helper}
            row={row}
            logoFor={logoFor}
            person={viewerName ? { name: viewerName, isViewer: true } : null}
            onOpenTask={onOpenTask}
            trailing={!isHiddenHelper(row) && row.where ? <span className="w-36 shrink-0 truncate text-right text-xs text-muted-foreground">{row.where.name}</span> : null}
          />
        ))}
      </ul>
    </li>
  );
}

const CHECKS: Record<string, { text: string; tone: string }> = {
  passing: { text: "Checks passing", tone: "text-success" },
  failing: { text: "Checks failing", tone: "text-destructive" },
  pending: { text: "Checks running", tone: "text-muted-foreground" },
};

function PullRequestRow({ pr, onOpenFrom }: { pr: InFlightPullRequest; onOpenFrom: (from: NonNullable<InFlightPullRequest["from"]>) => void }) {
  const checks = pr.checks ? CHECKS[pr.checks] : null;
  return (
    <li className="flex h-11 items-center gap-3 border-b border-border px-4">
      <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="w-36 shrink-0 truncate text-xs text-muted-foreground tabular-nums">
        {pr.repo}#{pr.number}
      </span>
      {pr.url ? (
        <a href={pr.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-sm text-foreground outline-none hover:underline focus-visible:underline">
          {pr.title}
        </a>
      ) : (
        <span className="min-w-0 flex-1 truncate text-sm text-foreground">{pr.title}</span>
      )}
      {checks ? <span className={cn("shrink-0 text-xs", checks.tone)}>{checks.text}</span> : null}
      {pr.watching ? (
        <span className="flex h-4.5 shrink-0 items-center gap-1 rounded-sm bg-tint px-1.5 text-2xs font-medium text-tint-foreground">
          <HugeiconsIcon icon={ViewIcon} strokeWidth={2} aria-hidden className="size-3" />
          Watching
        </span>
      ) : null}
      {pr.from ? (
        <button type="button" onClick={() => onOpenFrom(pr.from!)} className="max-w-[25%] shrink-0 truncate text-xs text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:underline">
          {pr.from.kind === "task" ? pr.from.id : pr.from.title || "A chat"}
        </button>
      ) : null}
    </li>
  );
}

function placeIcon(kind: string) {
  if (kind === "mac") return LaptopIcon;
  if (kind === "cloud") return CloudIcon;
  return ServerStack01Icon;
}

function PlaceBlock({ group, logoFor, onOpenRun }: { group: PlaceGroup; logoFor: LogoFor; onOpenRun: (run: ActiveRunEntry) => void }) {
  return (
    <li className="flex flex-col border-b border-border">
      <div className="flex h-9 items-center gap-2 px-4 text-xs text-muted-foreground">
        <HugeiconsIcon icon={placeIcon(group.kind)} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        <span className="font-medium text-foreground">{group.name}</span>
        <span className="tabular-nums">{group.count}</span>
      </div>
      <ul className="flex flex-col pb-1.5">
        {group.runs.map((run) => (
          <li key={run.id} className="flex h-9 items-center gap-3 pr-4 pl-9.5">
            <AgentLogo agent={logoFor(run.agent.id)} size={18} builtInMark="sparkle" />
            <button type="button" onClick={() => onOpenRun(run)} className="min-w-0 flex-1 truncate text-left text-sm text-foreground outline-none hover:underline focus-visible:underline">
              {run.target.taskId ? <span className="text-muted-foreground tabular-nums">{run.target.taskId} </span> : null}
              {run.title}
            </button>
            <span className={cn("flex max-w-[40%] shrink-0 items-center gap-1.5 truncate text-xs", run.waiting ? "font-medium text-warning" : "text-tint-foreground")}>
              <HalftoneSea state={run.status === "queued" ? "done" : "working"} size="glyph" />
              <span className="truncate">{run.waiting ? run.waiting.label : (run.currentStep ?? (run.status === "queued" ? "Starting" : "Working"))}</span>
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

export interface InFlightViewProps {
  sections: InFlightSections;
  logoFor: LogoFor;
  viewerName: string | null;
  loading: boolean;
  onOpenCard: (card: Approval) => void;
  onOpenLead: (lead: InFlightLead) => void;
  onOpenTask: (row: Helper) => void;
  onOpenFrom: (from: NonNullable<InFlightPullRequest["from"]>) => void;
  onOpenRun: (run: ActiveRunEntry) => void;
}

export function InFlightView({ sections, logoFor, viewerName, loading, onOpenCard, onOpenLead, onOpenTask, onOpenFrom, onOpenRun }: InFlightViewProps) {
  const working = sections.places.reduce((sum, group) => sum + group.count, 0);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" aria-busy={loading || undefined}>
      <section aria-label="Needs you">
        <SectionHeader title="Needs you" count={sections.needsYou.length} />
        {sections.needsYou.length ? (
          <ul>
            {sections.needsYou.map((card) => (
              <CardRow key={card.id} card={card} logoFor={logoFor} onOpen={onOpenCard} />
            ))}
          </ul>
        ) : (
          <Empty>{loading ? "Loading" : "Nothing needs you right now."}</Empty>
        )}
      </section>
      <section aria-label="Agents at work">
        <SectionHeader title="Agents at work" count={sections.leads.length} />
        {sections.leads.length ? (
          <ul>
            {sections.leads.map((lead) => (
              <LeadBlock key={lead.swarmId} lead={lead} logoFor={logoFor} viewerName={viewerName} onOpenLead={onOpenLead} onOpenTask={onOpenTask} />
            ))}
          </ul>
        ) : (
          <Empty>No agent has started subagents for you.</Empty>
        )}
      </section>
      <section aria-label="Pull requests">
        <SectionHeader title="Pull requests" count={sections.pullRequests.length} />
        {sections.pullRequests.length ? (
          <ul>
            {sections.pullRequests.map((pr) => (
              <PullRequestRow key={`${pr.repo}#${pr.number}`} pr={pr} onOpenFrom={onOpenFrom} />
            ))}
          </ul>
        ) : (
          <Empty>No open pull requests from your conversations.</Empty>
        )}
      </section>
      <section aria-label="Working">
        <SectionHeader title="Working" count={working} aside={placesLine(sections.places)} />
        {sections.places.length ? (
          <ul>
            {sections.places.map((group) => (
              <PlaceBlock key={`${group.kind}:${group.name}`} group={group} logoFor={logoFor} onOpenRun={onOpenRun} />
            ))}
          </ul>
        ) : (
          <Empty>Nothing is running.</Empty>
        )}
      </section>
    </div>
  );
}

/**
 * The page, live (./in-flight-live.ts): each lead's and each run's own events, read while the page
 * is open, change their rows at once; an agent's change, a card asked or answered, or a run's end
 * reads the route again shortly after, for what events don't carry.
 */
function useLiveInFlight(read: InFlightSections, listedAt: number, viewerId: string, workspaceId: string): InFlightSections {
  const store = useRunsStore();
  const queryClient = useQueryClient();
  const leadIds = read.leads.flatMap((lead) => (lead.run.id ? [lead.run.id] : []));
  const runIds = read.places.flatMap((group) => group.runs.map((run) => run.id));
  const key = [...new Set([...leadIds, ...runIds])].sort().join(",");
  const ids = useMemo(() => (key ? key.split(",") : []), [key]);
  useEffect(() => {
    const releases = ids.map((id) => store.watch(id));
    return () => {
      for (const release of releases) release();
    };
  }, [store, ids]);
  const states = useRunStates(store, ids);
  const liveOf = (id: string) => states.get(id);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readAgain = useRef(() => {});
  readAgain.current = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void queryClient.invalidateQueries({ queryKey: swarmKeys.inFlight(workspaceId) }), 500);
  };
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);
  useEffect(() => store.subscribeChanges((change) => (change.type === "approvals" || change.type === "ended" ? readAgain.current() : undefined)), [store]);
  const progress = leadsProgress(read.leads, liveOf);
  const seen = useRef(progress);
  useEffect(() => {
    if (progress > seen.current) readAgain.current();
    seen.current = progress;
  }, [progress]);

  return { ...read, leads: liveLeads(read.leads, listedAt, liveOf), places: runsByPlace(liveRuns(read.places.flatMap((group) => group.runs), liveOf, viewerId)) };
}

/** `/in-flight`, in the Inbox's activity. */
export function InFlightPage() {
  const leadingPadding = useLeadingPadding(16);
  const { me, workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const inFlight = useQuery(inFlightQuery(workspace.id));
  // On a server without In flight, the cards and the runs still come from the Inbox and the Running list.
  const fallback = inFlight.isSuccess && inFlight.data === null;
  const cards = useQuery({ ...inboxApprovalsQuery(workspace.id, "pending"), enabled: fallback });
  const runs = useQuery({ ...runningQuery(workspace.id), enabled: fallback });
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false });
  const logoFor: LogoFor = (agentId) => agents.data?.find((entry) => entry.id === agentId) ?? (agentId ? { id: agentId } : null);
  const read = inFlightSections(inFlight.data ?? null, { cards: cards.data ?? [], runs: runs.data ?? [] });
  const sections = useLiveInFlight(read, inFlight.dataUpdatedAt, me.user.id, workspace.id);
  // Each opens where it opens from the Inbox (shell/open-item.ts): its own activity.
  const openWhere = (taskId: string | null | undefined, chatId: string | null | undefined, title?: string | null) => {
    if (taskId) opener.open({ kind: "task", id: taskId, title: title ?? null });
    else if (chatId) opener.open({ kind: "chat", chat: { id: chatId } });
  };
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header {...windowDragRegion()} className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-3" style={{ paddingLeft: leadingPadding }}>
        <LeadingPanelToggle />
        <HugeiconsIcon icon={AirplaneTakeOff01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
        <h1 className="text-sm font-semibold">In flight</h1>
        <span className="flex-1 truncate text-xs text-muted-foreground">Everything your agents are carrying, across chats, tasks and places</span>
        <WindowControlsSlot />
      </header>
      {inFlight.isError ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">Can't load what's in flight.</p>
      ) : (
        <InFlightView
          sections={sections}
          logoFor={logoFor}
          viewerName={me.user.name}
          loading={inFlight.isPending}
          onOpenCard={(card) => openWhere(card.run?.taskId, card.run?.chatId)}
          onOpenLead={(lead) => openWhere(lead.run.taskId, lead.run.chatId, lead.run.title)}
          onOpenTask={(row) => opener.open({ kind: "task", id: row.task.id, title: row.task.title })}
          onOpenFrom={(from) => openWhere(from.kind === "task" ? from.id : null, from.kind === "chat" ? from.id : null, from.title)}
          onOpenRun={(run) => openWhere(run.target.taskId, run.target.chatId, run.title)}
        />
      )}
    </ShortcutScope>
  );
}
