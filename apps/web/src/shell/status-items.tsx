import { useNavigate } from "@tanstack/react-router";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { StatusItem } from "@otterflo/ui/components/status-bar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  AlertCircleIcon,
  ArrowReloadHorizontalIcon,
  CloudOffIcon,
  CloudSavingDone01Icon,
  HugeiconsIcon,
} from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { authorLabel, firstName } from "@/lib/storage/authors";
import { useTreeSyncStatus } from "@/lib/storage/workspace-storage";
import { at } from "@/lib/links";
import { LivePresenceStatus } from "@/features/live/presence-status";
import type { AgentActivityEntry } from "./runtime/agent-activity";
import { useAgentActivity, useSyncActivity } from "./runtime/workspace-runtime";

/*
 * The status bar's items (W04). Each renders nothing when it has nothing to say, so the bar
 * reads "All files synced" on a quiet day and grows only for exceptions.
 */

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** File sync: synced, syncing N files, N files didn't sync, reconnecting. */
export function SyncStatus() {
  const tree = useTreeSyncStatus();
  const sync = useSyncActivity();

  if (sync.failed.length > 0) {
    const count = sync.failed.length;
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <StatusItem
              tone="destructive"
              render={<button type="button" />}
              onClick={() => {
                for (const task of sync.failed) task.retry?.();
              }}
            />
          }
        >
          <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden />
          {plural(count, "file didn't sync", "files didn't sync")}
        </TooltipTrigger>
        <TooltipContent side="top">Try again</TooltipContent>
      </Tooltip>
    );
  }
  if (sync.running > 0) {
    return (
      <StatusItem>
        <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.75} aria-hidden />
        Syncing {plural(sync.running, "file", "files")}
      </StatusItem>
    );
  }
  if (tree.status === "error") {
    return (
      <StatusItem tone="destructive">
        <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden />
        Can't reach file storage
      </StatusItem>
    );
  }
  if (tree.status === "loading" || tree.status === "idle" || tree.feed === "connecting") {
    return (
      <StatusItem>
        <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.75} aria-hidden />
        Loading files
      </StatusItem>
    );
  }
  if (tree.feed === "reconnecting") {
    return (
      <StatusItem>
        <HugeiconsIcon icon={CloudOffIcon} strokeWidth={1.75} aria-hidden />
        Offline, reconnecting
      </StatusItem>
    );
  }
  return (
    <StatusItem>
      <HugeiconsIcon icon={CloudSavingDone01Icon} strokeWidth={1.75} aria-hidden />
      All files synced
    </StatusItem>
  );
}

/**
 * The runner that reaches the company's own tools (green dot and name). Runners aren't served
 * by the API yet, so this shows nothing.
 */
export function RunnerStatus() {
  return null;
}

/**
 * Agents at work (W04, W24): the halftone sea and "Claude Code for Alex", or "2 agents for Alex",
 * in indigo. A run waiting for the person's answer comes first (W06): it keeps its sea, and
 * "Claude Code is waiting for you" is amber, as in the Running list; it opens the Inbox.
 */
export function AgentStatus() {
  const { agents } = useAgentActivity();
  const { me } = useActiveWorkspace();
  const navigate = useNavigate();
  return <AgentStatusView agents={agents} viewerId={me.user.id} onOpenInbox={() => void navigate(at.inbox())} />;
}

/** What AgentStatus shows, from the agents at work: no data of its own, so the dev gallery can draw it. */
export function AgentStatusView({
  agents,
  viewerId,
  onOpenInbox,
}: {
  agents: readonly Pick<AgentActivityEntry, "agent" | "userId" | "userName" | "waiting">[];
  viewerId: string;
  onOpenInbox: () => void;
}) {
  const waiting = agents.find((entry) => entry.waiting && entry.userId === viewerId);
  if (waiting) {
    return (
      <Tooltip>
        <TooltipTrigger render={<StatusItem tone="warning" render={<button type="button" />} onClick={onOpenInbox} />}>
          <HalftoneSea state="working" size="row" />
          {waiting.agent.name} is waiting for you
        </TooltipTrigger>
        <TooltipContent side="top">Open the Inbox</TooltipContent>
      </Tooltip>
    );
  }
  const first = agents[0];
  if (!first) return null;
  const onePerson = agents.length > 1 && agents.every((entry) => entry.userName === first.userName);
  const label = onePerson
    ? `${agents.length} agents for ${firstName(first.userName)}`
    : authorLabel({ name: first.userName, agent: first.agent });
  return (
    <StatusItem tone="working">
      <HalftoneSea state="working" size="row" label="Working" />
      {label}
      {agents.length > 1 && !onePerson ? <span className="text-muted-foreground">+{agents.length - 1}</span> : null}
    </StatusItem>
  );
}

/**
 * Who else is here ("3 here", W143): everyone else in the workspace now, people and agents, as
 * tiny faces that open who's here (features/live). Nothing while you're alone or live is off.
 */
export function PresenceStatus() {
  return <LivePresenceStatus />;
}
