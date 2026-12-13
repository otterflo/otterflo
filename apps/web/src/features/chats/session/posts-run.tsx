import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { toast } from "@otterflo/ui/components/sonner";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  AlertCircleIcon,
  ArrowRight01Icon,
  ArrowReloadHorizontalIcon,
  Clock01Icon,
  ComputerTerminal01Icon,
  Database01Icon,
  File01Icon,
  Globe02Icon,
  HugeiconsIcon,
  LockKeyIcon,
  PencilEdit02Icon,
  Search01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { queryKeys } from "@/lib/api/queries";
import type { ChatFile, Message } from "@/lib/api/types";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, pathOf } from "@/lib/tree/tree-state";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { displayName, displayNameOfPath, fileRole, fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { ApprovalCard, HiddenApprovalCard } from "../approval-card";
import { ChatFileChip } from "../chat-file-chip";
import { AgentReply } from "@otterflo/ui/components/first-light";
import { ChatMarkdown } from "../chat-markdown";
import { baseName, clockTime, firstName } from "../format";
import { HiddenLine } from "../hidden-line";
import { isRunActive, pendingApprovals, type RunState } from "../run-state";
import type { Approval, ApprovalDecision } from "../run-types";
import type { RunViewProps } from "../run-view";
import { useNow } from "../use-now";
import { useRun, useRunsStore } from "../use-runs";
import { SentInRun } from "../sent-while-working";
import { useSharedChat } from "../shared-chat";
import { endLine, postMayHaveLanded, runCostLine, runSteps, statusLine, statusTone, stepCounts, type StepCount } from "./posts";
import { ForChip } from "./session-panel";
import { useSessionPanel } from "./session-split";
import { SummaryText } from "@/features/runs/summary-text";
import { ChatAgentsCard } from "@/features/swarms/agents-card";
import { splitAroundAgents } from "@/features/swarms/reports";

/*
 * A run with posts in the conversation (W47, "Conversation, steps folded"): the agent, who it
 * works for, and what it posted, each post with its time; under the first, "Show steps" with what
 * the run did, which opens its session in the right panel. While it works, one line with the
 * halftone sea says what it is doing, in amber words while it waits for an approval. Approval
 * cards show only to the person they are for; the others see whom the run waits on.
 */

const COUNT_ICONS: Record<StepCount["kind"], IconSvgElement> = {
  read: File01Icon,
  query: Database01Icon,
  edit: PencilEdit02Icon,
  search: Search01Icon,
  command: ComputerTerminal01Icon,
  web: Globe02Icon,
};

export function PostsRun({ runId, replies, fallbackAgent, workspaceId, viewerId, live, denyingId, onDenyingChange, openPath, reports, sent, openFile }: RunViewProps) {
  const run = useRun(runId, { follow: live });
  const store = useRunsStore();
  const queryClient = useQueryClient();
  const session = useSessionPanel();
  const agentId = run.run?.agent.id ?? replies[0]?.author.agent?.id ?? fallbackAgent?.id ?? null;
  const agentName = agentDisplayName({ id: agentId, name: run.run?.agent.name ?? replies[0]?.author.agent?.name ?? fallbackAgent?.name });
  const agentList = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  const agent: AgentLogoProps["agent"] = agentList.data?.find((entry) => entry.id === agentId) ?? (agentId ? { id: agentId } : null);
  const person = run.run?.startedBy ?? (replies[0]?.author.userId ? { userId: replies[0].author.userId, name: replies[0].author.name } : null);
  const active = isRunActive(run);
  const now = useNow(1_000, active);
  const chatId = run.run?.chatId ?? replies[0]?.chatId ?? null;

  // A post lands in the chat's messages before its step ends: read them again then.
  const previous = useRef(run);
  useEffect(() => {
    if (chatId && postMayHaveLanded(previous.current, run)) void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
    previous.current = run;
  }, [run, chatId, queryClient]);

  // `cancel`: a plan card's Cancel, which ends the run (../plan-card.tsx).
  const decide = (approvalId: string, decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options?: { cancel?: boolean }) => {
    store
      .decide(runId, approvalId, decision, { message, inputs, cancel: options?.cancel, by: { userId: viewerId, name: "" } })
      .then(() => onDenyingChange(null))
      .catch((error: unknown) => toast.error("Couldn't answer", { description: error instanceof Error ? error.message : "Try again." }));
  };

  return (
    <PostsRunBody
      run={run}
      posts={replies.filter((reply) => reply.role === "assistant")}
      sent={sent}
      openFile={openFile}
      agent={agent}
      agentName={agentName}
      person={person}
      viewerId={viewerId}
      live={live}
      now={now}
      open={session?.runId === runId}
      modelName={agentList.data?.flatMap((entry) => entry.models).find((item) => item.id === run.run?.model.id)?.name ?? null}
      onToggleSession={() => session?.toggle(runId)}
      onOpenSession={() => session?.open(runId)}
      openPath={openPath}
      agents={<ChatAgentsCard run={run} workspaceId={workspaceId} viewerId={viewerId} openPath={openPath} reports={reports} />}
      agentsAt={run.swarm?.startedAt ?? null}
      approvalCard={(approval) => {
        const props = {
          approval,
          agentName,
          deciding: run.deciding[approval.id],
          denying: denyingId === approval.id,
          onDenyingChange: (denying: boolean) => onDenyingChange(denying ? approval.id : null),
          onDecide: (decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options?: { cancel?: boolean }) =>
            decide(approval.id, decision, message, inputs, options),
        };
        return approval.hidden ? <HiddenApprovalCard key={approval.id} {...props} /> : <ApprovalCard key={approval.id} {...props} run={run.run} agent={agent} viewerId={viewerId} />;
      }}
    />
  );
}

/** What PostsRun shows, from the run's state: no data of its own, so the dev preview can draw it. */
export function PostsRunBody({
  run,
  posts,
  agent,
  agentName,
  person,
  viewerId,
  live,
  now,
  open,
  modelName,
  onToggleSession,
  onOpenSession,
  openPath,
  approvalCard,
  agents,
  agentsAt = null,
  sent = [],
  openFile = () => undefined,
}: {
  run: RunState;
  /** The run's posts (and final answer), oldest first. */
  posts: readonly Message[];
  /** People's messages it got while it worked (../run-messages.ts), oldest first: among its posts, by when it got them. */
  sent?: readonly Message[];
  openFile?: (nodeId: string) => void;
  agent: AgentLogoProps["agent"];
  agentName: string;
  person: { userId: string; name: string } | null;
  viewerId: string;
  /** The chat's newest run: its bar shows ⌘⇧S. */
  live: boolean;
  now: number;
  /** Its session is open in the right panel. */
  open: boolean;
  modelName: string | null;
  onToggleSession: () => void;
  onOpenSession: () => void;
  openPath: (path: string) => void;
  /** The card for an approval that waits for this reader. */
  approvalCard: (approval: Approval) => ReactNode;
  /** A lead's agents, under its posts (features/swarms). */
  agents?: ReactNode;
  /** When its first agent started (ms): posts after it read below the agents card, the lead's reply after a wake among them. */
  agentsAt?: number | null;
}) {
  const steps = runSteps(run);
  const active = isRunActive(run);
  const status = statusLine(run, agentName, viewerId);
  const tone = statusTone(run);
  const end = endLine(run, agentName, posts.length > 0, viewerId);
  const pending = pendingApprovals(run);
  const firstAt = posts[0]?.createdAt ?? run.run?.createdAt ?? null;
  // The posts from before its agents started, its agents card, then the rest (features/swarms).
  const around = splitAroundAgents(
    [...posts, ...sent].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    agentsAt,
  );
  const { shared } = useSharedChat();
  // `index` counts every post (the first one's time is in the header); the steps bar follows the first one from before the agents.
  const postBlock = (post: Message, index: number, withBar: boolean) =>
    post.role === "user" ? (
      <div key={post.id} className="flex flex-col gap-2">
        <SentInRun block={{ text: post.content, author: null }} message={post} shared={shared} onOpen={openFile} />
        {withBar ? bar : null}
      </div>
    ) : (
      <div key={post.id} className="flex flex-col gap-2">
        {index > 0 ? (
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {clockTime(post.createdAt)}
            {post.source === "final_answer" ? <FinalAnswerMark agentName={agentName} /> : null}
          </span>
        ) : null}
        <Post post={post} onOpen={openPath} />
        {withBar ? bar : null}
      </div>
    );

  const bar =
    steps.length > 0 || run.ended ? (
      <StepsBar
        count={steps.length}
        counts={stepCounts(steps)}
        cost={runCostLine(run, now)}
        model={run.run?.model.id ?? null}
        modelName={modelName}
        open={open}
        shortcut={live}
        onToggle={onToggleSession}
      />
    ) : null;

  return (
    <AgentReply aria-label={`${agentName} for ${person ? firstName(person.name) : "you"}`}>
      <header className="flex min-h-5 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <AgentLogo agent={agent} size={20} builtInMark="sparkle" />
        <span className="truncate text-sm font-medium text-foreground">{agentName}</span>
        {person ? <ForChip name={person.name} mine={person.userId === viewerId} /> : null}
        {firstAt ? <span className="shrink-0 text-xs text-muted-foreground">{clockTime(firstAt)}</span> : null}
        {posts[0]?.source === "final_answer" ? <FinalAnswerMark agentName={agentName} /> : null}
      </header>

      {around.before.length === 0 ? bar : null}
      {around.before.map((post, index) => postBlock(post, index, index === 0))}

      {agents}
      {around.after.map((post, index) => postBlock(post, around.before.length + index, false))}

      {pending.map((approval) =>
        approval.requestedFor.userId === viewerId ? (
          approvalCard(approval)
        ) : (
          <p key={approval.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-warning" />
            Waiting on {firstName(approval.requestedFor.name)}'s approval
          </p>
        ),
      )}

      {status ? (
        <button
          type="button"
          onClick={onOpenSession}
          data-tone={tone ?? undefined}
          className={cn(
            "flex w-fit max-w-full items-center gap-2 rounded-sm text-left text-xs outline-none hover:underline focus-visible:underline",
            tone === "waiting" ? "font-medium text-warning" : tone === "queued" ? "text-muted-foreground" : "text-tint-foreground",
          )}
          aria-label={`${status}. Show the steps`}
        >
          {/* Queued: the sea lies flat until the agent starts. Waiting for someone keeps the moving sea. */}
          <HalftoneSea state={tone === "queued" ? "done" : "working"} size="row" />
          <span className="truncate">{status}</span>
        </button>
      ) : null}
      {active && run.stream === "reconnecting" ? (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Connection lost. Reconnecting
        </span>
      ) : null}

      {end ? (
        <p className={cn("flex items-center gap-1.5 text-xs", run.status === "failed" ? "text-destructive" : "text-muted-foreground")}>
          {run.status === "failed" ? <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" /> : null}
          <span className="min-w-0">
            <SummaryText text={end} />
          </span>
        </p>
      ) : null}
      {run.ended && run.changedFiles.length > 0 ? <ChangedFiles paths={run.changedFiles} openPath={openPath} /> : null}
    </AgentReply>
  );
}

function FinalAnswerMark({ agentName }: { agentName: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="shrink-0 cursor-default text-xs text-muted-foreground" />}>· final answer</TooltipTrigger>
      <TooltipContent>{agentName} posted nothing, so its last words are shown</TooltipContent>
    </Tooltip>
  );
}

/** One post: its text, or that it is hidden from this reader (by folders or data sources), and the files it attached. */
export function Post({ post, onOpen }: { post: Message; onOpen: (path: string) => void }) {
  if (post.hidden) return <HiddenLine sources={post.sources} dataSources={post.dataSources} plugins={post.plugins} />;
  return (
    <>
      <ChatMarkdown text={post.content} />
      <PostAttachments chatId={post.chatId} attachments={post.attachments as PostAttachment[]} onOpen={onOpen} />
    </>
  );
}

type PostAttachment = { nodeId?: string; hidden?: boolean; name?: string | null; chatFile?: ChatFile };

function PostAttachments({ chatId, attachments, onOpen }: { chatId: string; attachments: PostAttachment[]; onOpen: (path: string) => void }) {
  const tree = useTreeState();
  if (!attachments.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {attachments.map((attachment, index) => {
        if (attachment.hidden || !attachment.nodeId) {
          return (
            <span key={index} className="flex h-[22px] items-center gap-1.5 rounded-sm border border-border px-1.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              Hidden{attachment.name ? `: in ${attachment.name}` : ""}
            </span>
          );
        }
        if (attachment.chatFile) return <ChatFileChip key={attachment.nodeId} chatId={chatId} nodeId={attachment.nodeId} file={attachment.chatFile} />;
        const node = getNode(tree, attachment.nodeId);
        const path = node ? pathOf(tree, attachment.nodeId) : null;
        const gone = tree.loaded && !node;
        return (
          <button
            key={attachment.nodeId}
            type="button"
            disabled={!path}
            onClick={() => path && onOpen(path)}
            className="flex h-[22px] max-w-60 items-center gap-1.5 rounded-sm border border-border bg-background px-1.5 text-xs text-foreground outline-none hover:bg-accent focus-visible:border-border-focus disabled:text-muted-foreground"
          >
            <NodeIcon name={node?.name ?? "File"} mediaType={node?.mediaType} role={node ? fileRole(node, tree) : "file"} strokeWidth={1.75} className="size-3.5 shrink-0" />
            <span className="truncate">{gone ? "Deleted file" : node ? displayName(node, tree) : "File"}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * "Show steps (12)", with what the run did and what it cost (W47's folded bar). It opens the
 * run's session in the right panel, and closes it again.
 */
function StepsBar({
  count,
  counts,
  cost,
  model,
  modelName,
  open,
  shortcut,
  onToggle,
}: {
  count: number;
  counts: StepCount[];
  cost: string;
  model: string | null;
  modelName: string | null;
  open: boolean;
  /** The chat's newest run: ⌘⇧S opens it, said in the bar's tooltip. */
  shortcut: boolean;
  onToggle: () => void;
}) {
  const bar = (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className={cn(
        "flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md px-1 text-left text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground",
        open && "bg-accent text-foreground",
      )}
    >
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className={cn("size-3.5 shrink-0 motion-safe:transition-transform", open && "rotate-180")} />
      <span className="shrink-0 text-xs font-medium">
        {open ? "Hide steps" : "Show steps"} <span className="font-normal text-muted-foreground">({count})</span>
      </span>
      {/* Counts that don't fit wrap onto a line of their own, which stays out of sight. */}
      <span className="flex h-4 min-w-0 flex-wrap items-center gap-x-2.5 overflow-hidden pl-1">
        {counts.map((item) => (
          <span key={item.kind} className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <HugeiconsIcon icon={COUNT_ICONS[item.kind]} strokeWidth={2} aria-hidden className="size-3" />
            {item.label}
          </span>
        ))}
      </span>
      <span className="flex-1" />
      {/* W47: the model is in the session's header; here it is the cost line's tooltip. */}
      {cost ? (
        <span className="shrink-0 text-xs text-muted-foreground" title={modelName ?? model ?? undefined}>
          {cost}
        </span>
      ) : null}
    </button>
  );
  return shortcut ? <KeyTooltip keys="mod+shift+s">{bar}</KeyTooltip> : bar;
}

/** The files the run changed: each opens in the editor, where Keep and Rewind wait. */
function ChangedFiles({ paths, openPath }: { paths: readonly string[]; openPath: (path: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="pr-0.5 text-xs text-muted-foreground">Changed</span>
      {paths.map((path) => (
        <button
          key={path}
          type="button"
          onClick={() => openPath(path)}
          title={path}
          className="flex h-[22px] max-w-64 items-center gap-1.5 rounded-sm border border-border bg-muted px-1.5 text-sm text-foreground outline-none hover:bg-accent focus-visible:border-border-focus"
        >
          <NodeIcon name={baseName(path)} role={fileRoleAt(baseName(path), path)} strokeWidth={1.75} className="size-3.5 shrink-0" />
          <span className="truncate">{displayNameOfPath(path)}</span>
        </button>
      ))}
    </div>
  );
}
