import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { ListRow } from "@otterflo/ui/components/list-row";
import { PageBody } from "@otterflo/ui/components/page-body";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Tag } from "@otterflo/ui/components/tag";
import { CloudIcon, GitPullRequestIcon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { approvalLabel } from "@/features/chats/approval-text";
import { timeAgo } from "@/features/chats/format";
import type { Approval } from "@/features/chats/run-types";
import { useRunsStore } from "@/features/chats/use-runs";
import { RowSkeletons, TryAgain } from "@/features/files/home/home-section";
import { AnyIcon, type AnyIconValue } from "@/features/icons/any-icon";
import { inboxApprovalsQuery } from "@/features/inbox/use-inbox";
import { runningQuery, type ActiveRunEntry } from "@/features/runs/api";
import { openRunSheet } from "@/features/runs/run-sheet-store";
import { isStill } from "@/features/runs/running";
import { useRunStates } from "@/features/runs/use-running";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { AgentLogo, agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { PageTop } from "@/shell/page-top";
import { useOpenItem } from "@/shell/use-open-item";
import { AgentRow } from "./agent-row";
import { inFlightQuery, swarmKeys } from "./api";
import { inFlightSections, runsByPlace, type InFlightSections, type PlaceGroup } from "./group";
import { leadsProgress, liveLeads, liveRuns } from "./in-flight-live";
import { isHiddenHelper, type InFlightLead, type InFlightPullRequest } from "./types";
import { goingCount, needsYouCount, needsYouText, placesLine, poolLine, waitingLine } from "./words";

/*
 * In flight ("In flight"): one page per person, beside the Inbox, with everything their agents
 * are carrying across chats, tasks and places. Every open card, oldest first; each lead with the
 * subagents it started, their states, the pool spent and where each runs; every open pull request
 * from their conversations, with its checks, its watch and where it came from; and the runs going
 * now, by place. Amber is only what waits for the reader.
 */

type LogoFor = (agentId: string) => AgentLogoProps["agent"];

function Section({ title, count, aside, empty, children }: { title: string; count: number; aside?: string; empty: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1 not-first:mt-8">
      <SectionTitle id={id} note={count > 0 ? <span className="tabular-nums">{count}</span> : null} action={aside || null}>
        {title}
      </SectionTitle>
      {count > 0 ? children : <p className="py-2 text-sm text-muted-foreground">{empty}</p>}
    </section>
  );
}

function CardRow({ card, logoFor, onOpen }: { card: Approval; logoFor: LogoFor; onOpen: (card: Approval) => void }) {
  const agentId = card.run?.agent.id ?? card.agent?.id ?? "";
  const agentName = card.run ? agentDisplayName({ id: agentId, name: card.run.agent.name }) : (card.agent?.name ?? "An agent");
  const where = card.run?.taskId ?? (card.lead?.title ? `for ${agentDisplayName(card.lead.agent)}` : null);
  return (
    <li>
      <ListRow picture={<AgentLogo agent={logoFor(agentId)} size={28} />} title={approvalLabel(card)} note={[agentName, where]} time={timeAgo(card.createdAt)} onClick={() => onOpen(card)} />
    </li>
  );
}

function LeadBlock({ lead, viewerName, onOpenLead }: { lead: InFlightLead; viewerName: string | null; onOpenLead: (lead: InFlightLead) => void }) {
  const going = goingCount(lead.helpers);
  const needsYou = needsYouText(needsYouCount(lead.helpers));
  const pool = lead.run.budget && lead.spent ? poolLine({ spentCents: lead.spent.costCents, maxCostCents: lead.run.budget.maxCostCents, spentMinutes: lead.spent.minutes, maxMinutes: lead.run.budget.maxMinutes }) : null;
  const waiting = lead.run.status === "waiting_helpers" && going > 0 ? waitingLine(going, lead.helpers.length) : null;
  const name = agentDisplayName(lead.run.agent);
  return (
    <li className="flex flex-col pb-3">
      <ListRow
        divided={false}
        picture={<AgentLogo agent={lead.run.agent} size={28} />}
        working={going > 0 ? "Working" : false}
        title={lead.run.title || name}
        note={[lead.run.title ? name : null, lead.device ? `on ${lead.device}` : null, waiting, pool]}
        tags={needsYou ? <Tag tone="amber">{needsYou}</Tag> : null}
        onClick={() => onOpenLead(lead)}
      />
      <ul className="mt-1 flex flex-col divide-y divide-line-subtle rounded-lg border border-border">
        {lead.helpers.map((row) => (
          <AgentRow
            key={isHiddenHelper(row) ? row.key : row.helper}
            row={row}
            person={viewerName ? { name: viewerName, isViewer: true } : null}
            place={isHiddenHelper(row) ? null : row.where?.name}
          />
        ))}
      </ul>
    </li>
  );
}

function PullRequestRow({ pr, onOpen, onOpenFrom }: { pr: InFlightPullRequest; onOpen: (pr: InFlightPullRequest) => void; onOpenFrom: (from: NonNullable<InFlightPullRequest["from"]>) => void }) {
  const { from, mountId, url } = pr;
  return (
    <li>
      <ListRow
        picture={<HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.75} aria-hidden className="size-4.5 text-muted-foreground" />}
        title={pr.title}
        note={[
          `${pr.repo}#${pr.number}`,
          pr.checks === "pending" ? "Checks running" : null,
          pr.watching ? "Watching" : null,
          from ? (
            <button type="button" onClick={() => onOpenFrom(from)} className="outline-none hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline">
              {from.kind === "task" ? from.id : from.title || "A chat"}
            </button>
          ) : null,
        ]}
        tags={
          pr.checks === "failing" ? (
            <Tag tone="red">Checks failing</Tag>
          ) : pr.checks === "passing" ? (
            <span title="Checks pass" className="flex">
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
              <span className="sr-only">Checks pass</span>
            </span>
          ) : null
        }
        // Its page in Code where this person has the repo, else on GitHub.
        {...(mountId ? { onClick: () => onOpen(pr) } : url ? { render: <a href={url} target="_blank" rel="noreferrer" /> } : {})}
      />
    </li>
  );
}

const placeIcon = (kind: string): AnyIconValue => (kind === "cloud" ? CloudIcon : "computer");

/** What a run says of itself: whom it waits for, its newest step, or only that it works. */
function runLine(run: ActiveRunEntry): string {
  if (run.status === "queued") return "Starting";
  if (run.status === "waiting_helpers" && run.helpers?.going) return waitingLine(run.helpers.going, run.helpers.total);
  if (run.status === "waiting_approval" && !run.waiting) return "Waiting for an answer";
  return run.currentStep ?? "Working";
}

function PlaceBlock({ group, logoFor, onOpenRun }: { group: PlaceGroup; logoFor: LogoFor; onOpenRun: (run: ActiveRunEntry) => void }) {
  const id = useId();
  return (
    <li className="flex flex-col not-first:mt-4">
      <h3 id={id} className="flex h-8 items-center gap-2 text-[12px] leading-4 text-muted-foreground">
        <AnyIcon icon={placeIcon(group.kind)} strokeWidth={1.75} className="size-3.5" />
        <span className="min-w-0 truncate">{group.name}</span>
        <span className="tabular-nums">{group.count}</span>
      </h3>
      <ul aria-labelledby={id} className="flex flex-col">
        {group.runs.map((run) => (
          <li key={run.id}>
            <ListRow
              picture={<AgentLogo agent={logoFor(run.agent.id)} size={28} />}
              working={isStill({ status: run.status, waiting: run.waiting, agents: run.helpers }) ? false : "Working"}
              title={run.title}
              note={[run.target.taskId, agentDisplayName(run.agent), run.waiting ? null : runLine(run)]}
              tags={run.waiting ? <Tag tone="amber">{run.waiting.label}</Tag> : null}
              onClick={() => onOpenRun(run)}
            />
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
  /** A pull request of a repo this person has: its page in Code. */
  onOpenPull: (pr: InFlightPullRequest) => void;
  onOpenFrom: (from: NonNullable<InFlightPullRequest["from"]>) => void;
  onOpenRun: (run: ActiveRunEntry) => void;
}

export function InFlightView({ sections, logoFor, viewerName, loading, onOpenCard, onOpenLead, onOpenPull, onOpenFrom, onOpenRun }: InFlightViewProps) {
  const working = sections.places.reduce((sum, group) => sum + group.count, 0);
  if (loading) {
    return (
      <PageBody width="list" aria-busy>
        <p role="status" className="sr-only">
          Loading
        </p>
        <RowSkeletons count={5} />
      </PageBody>
    );
  }
  return (
    <PageBody width="list">
      <Section title="Needs you" count={sections.needsYou.length} empty="Nothing needs you right now.">
        <ul>
          {sections.needsYou.map((card) => (
            <CardRow key={card.id} card={card} logoFor={logoFor} onOpen={onOpenCard} />
          ))}
        </ul>
      </Section>
      <Section title="Agents at work" count={sections.leads.length} empty="No agent has started subagents for you.">
        <ul>
          {sections.leads.map((lead) => (
            <LeadBlock key={lead.swarmId} lead={lead} viewerName={viewerName} onOpenLead={onOpenLead} />
          ))}
        </ul>
      </Section>
      <Section title="Pull requests" count={sections.pullRequests.length} empty="No open pull requests from your conversations.">
        <ul>
          {sections.pullRequests.map((pr) => (
            <PullRequestRow key={`${pr.repo}#${pr.number}`} pr={pr} onOpen={onOpenPull} onOpenFrom={onOpenFrom} />
          ))}
        </ul>
      </Section>
      <Section title="Working" count={working} aside={placesLine(sections.places)} empty="Nothing is running.">
        <ul>
          {sections.places.map((group) => (
            <PlaceBlock key={`${group.kind}:${group.name}`} group={group} logoFor={logoFor} onOpenRun={onOpenRun} />
          ))}
        </ul>
      </Section>
    </PageBody>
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
      <PageTop>
        <Crumbs items={[{ icon: <ColorIcon name="inbox" size={16} />, label: "Inbox", render: <Link {...at.inbox()} /> }, { label: "In flight" }]} />
      </PageTop>
      {inFlight.isError ? (
        <PageBody width="list">
          <TryAgain onRetry={() => void inFlight.refetch()}>Can't load what's in flight.</TryAgain>
        </PageBody>
      ) : (
        <InFlightView
          sections={sections}
          logoFor={logoFor}
          viewerName={me.user.name}
          loading={inFlight.isPending}
          onOpenCard={(card) => openWhere(card.run?.taskId, card.run?.chatId)}
          onOpenLead={(lead) => openWhere(lead.run.taskId, lead.run.chatId, lead.run.title)}
          onOpenPull={(pr) => pr.mountId && opener.open({ kind: "pull", mountId: pr.mountId, number: pr.number, repo: pr.repo })}
          onOpenFrom={(from) => openWhere(from.kind === "task" ? from.id : null, from.kind === "chat" ? from.id : null, from.title)}
          onOpenRun={(run) => {
            const { taskId, chatId, path } = run.target;
            if (taskId || chatId) openWhere(taskId, chatId, run.title);
            else openRunSheet({ runId: run.id, title: run.title, ...(path ? { path } : {}) });
          }}
        />
      )}
    </ShortcutScope>
  );
}
