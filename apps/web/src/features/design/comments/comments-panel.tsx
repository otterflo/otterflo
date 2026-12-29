import { useQuery } from "@tanstack/react-query";
import { AgentLogo } from "@/lib/agents";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowTurnBackwardIcon,
  ArrowUpRight01Icon,
  Cancel01Icon,
  Delete02Icon,
  FilterHorizontalIcon,
  HugeiconsIcon,
  MoreHorizontalIcon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { OpenLink } from "@/shell/open-link";
import { PersonMark } from "@/features/tasks/task-bits";
import { useNow } from "@/lib/use-now";
import { giveKeyboardBack } from "../canvas/keyboard";
import type { DesignApi } from "../extensions";
import { findNode } from "../live-data/live-bits";
import { commentsQuery, useDeleteComment, usePostComment, useUpdateComment } from "./api";
import { CommentBody } from "./comment-body";
import { MentionField } from "./mention-field";
import { plainBody } from "./mentions";
import { useMentionables } from "./people";
import {
  anchorLabel,
  chatForComment,
  countsLabel,
  filterThreads,
  isResolved,
  latestActivity,
  numberThreads,
  shortAgo,
  type AnchorNames,
  type CommentAnchor,
  type DesignComment,
  type Thread,
  type ThreadFilter,
} from "./threads";
import { hideComments, updateCommentsUi, useCommentsUi } from "./ui-state";
import { readLead } from "@/features/swarms/activity";

const FILTER_LABELS: Record<ThreadFilter, string> = { all: "Open and resolved", open: "Open", resolved: "Resolved" };

/** Names an anchor's artboard and layer from the loaded design. */
export function useAnchorNames(api: DesignApi): (anchor: CommentAnchor) => AnchorNames {
  const artboards = api.design.artboards;
  return useMemo(() => {
    const byId = new Map(artboards.map((artboard) => [artboard.id, artboard]));
    return (anchor: CommentAnchor) => {
      const artboard = byId.get(anchor.artboard);
      if (!artboard) return { artboard: null, layer: null };
      const node = anchor.oid ? findNode(artboard.tree.root, anchor.oid) : null;
      return { artboard: artboard.tree.name ?? artboard.tree.root.label, layer: node?.label ?? null };
    };
  }, [artboards]);
}

/**
 * The Comments panel (W109): threads with "N open · M resolved", each with its replies, a reply
 * field (R) and Resolve; resolved threads fold into one line. A pin placed on the canvas opens
 * a new thread at the top. @ an agent to have it make the change: the thread links to its chat.
 */
export function CommentsPanel({ api }: { api: DesignApi }) {
  const { workspace } = useActiveWorkspace();
  const nodeId = api.design.nodeId;
  const ui = useCommentsUi(nodeId);
  const list = useQuery(commentsQuery(workspace.id, nodeId));
  const post = usePostComment(workspace.id, nodeId);
  const names = useAnchorNames(api);
  const now = useNow(30_000);
  const box = useRef<HTMLDivElement>(null);

  const threads = list.data?.threads ?? [];
  const numbers = useMemo(() => numberThreads(threads), [threads]);
  const shown = useMemo(() => filterThreads(threads, ui.filter), [threads, ui.filter]);
  const counts = list.data?.counts ?? { open: 0, resolved: 0 };

  return (
    <div ref={box} className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border pr-2 pl-3">
        <span className="text-sm font-semibold text-foreground">Comments</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{list.isSuccess ? countsLabel(counts) : ""}</span>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Filter comments" />} />}>
              <HugeiconsIcon icon={FilterHorizontalIcon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>{FILTER_LABELS[ui.filter]}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Show</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={ui.filter} onValueChange={(value) => updateCommentsUi(nodeId, { filter: value as ThreadFilter })}>
                {(Object.keys(FILTER_LABELS) as ThreadFilter[]).map((filter) => (
                  <DropdownMenuRadioItem key={filter} value={filter}>
                    {FILTER_LABELS[filter]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon-sm" aria-label="Close the comments" onClick={() => hideComments(api)} className="-ml-1">
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {ui.draft ? (
          <div className="flex flex-col gap-2 border-b border-border bg-tint p-3">
            <div className="flex items-center gap-2">
              <PinMark label="+" active />
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{anchorLabel(ui.draft, names)}</span>
              <span className="text-2xs text-muted-foreground">New</span>
            </div>
            <MentionField
              autoFocus
              placeholder="Add a comment, or @ an agent"
              onCancel={() => updateCommentsUi(nodeId, { draft: null })}
              onSubmit={async (body) => {
                const anchor = ui.draft!;
                try {
                  const comment = await post.mutateAsync({ body, anchor: { artboard: anchor.artboard, x: anchor.x, y: anchor.y, ...(anchor.oid ? { oid: anchor.oid } : {}) } });
                  updateCommentsUi(nodeId, { draft: null, active: comment.id });
                  // Its field goes: the canvas has the keyboard, where R replies.
                  if (box.current?.contains(document.activeElement)) giveKeyboardBack(box.current);
                  return true;
                } catch {
                  return false;
                }
              }}
            />
          </div>
        ) : null}

        {list.isPending ? (
          <div className="flex flex-col gap-3 p-3" aria-busy="true">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-3 w-56" />
            <Skeleton className="h-3 w-32" />
          </div>
        ) : list.isError ? (
          <p role="alert" className="p-3 text-xs text-muted-foreground">
            Can't load the comments.{" "}
            <button type="button" onClick={() => void list.refetch()} className="rounded-xs text-link outline-none hover:underline focus-visible:underline pointer-coarse:py-3">
              Try again
            </button>
          </p>
        ) : shown.length === 0 && !ui.draft ? (
          <p className="p-3 text-xs text-muted-foreground">
            {threads.length === 0 ? "No comments yet. Press C and click anywhere on the canvas to pin one." : ui.filter === "open" ? "Nothing open." : "Nothing resolved yet."}
          </p>
        ) : (
          shown.map((thread) =>
            isResolved(thread) && ui.active !== thread.root.id ? (
              <ResolvedRow key={thread.root.id} thread={thread} label={anchorLabel(thread.root.anchor, names)} onOpen={() => updateCommentsUi(nodeId, { active: thread.root.id })} />
            ) : (
              <ThreadCard
                key={thread.root.id}
                api={api}
                thread={thread}
                number={numbers.get(thread.root.id) ?? 0}
                label={anchorLabel(thread.root.anchor, names)}
                active={ui.active === thread.root.id}
                focusSignal={ui.active === thread.root.id ? ui.replyFocus : 0}
                now={now}
              />
            ),
          )
        )}
      </div>
    </div>
  );
}

function ThreadCard({
  api,
  thread,
  number,
  label,
  active,
  focusSignal,
  now,
}: {
  api: DesignApi;
  thread: Thread;
  number: number;
  label: string;
  active: boolean;
  focusSignal: number;
  now: Date;
}) {
  const { workspace } = useActiveWorkspace();
  const nodeId = api.design.nodeId;
  const post = usePostComment(workspace.id, nodeId);
  const update = useUpdateComment(workspace.id, nodeId);
  const resolved = isResolved(thread);
  const anchor = thread.root.anchor;

  const focusAnchor = () => {
    updateCommentsUi(nodeId, { active: thread.root.id });
    if (anchor?.oid) api.select({ artboard: anchor.artboard, oids: [anchor.oid] });
    if (anchor) api.reveal(anchor.artboard, anchor.oid);
  };

  return (
    <div
      className={cn("group/thread flex flex-col gap-2 border-b border-border p-3", active && "bg-selected")}
      onMouseDown={(event) => {
        if (!(event.target as HTMLElement).closest("button, a, [role='menuitem']")) updateCommentsUi(nodeId, { active: thread.root.id });
      }}
    >
      <div className="flex items-center gap-2">
        <PinMark label={resolved ? <CheckGlyph /> : String(number)} muted={resolved} />
        <button
          type="button"
          onClick={focusAnchor}
          className="min-w-0 flex-1 truncate text-left text-xs font-medium text-foreground outline-none hover:underline focus-visible:underline"
        >
          {label}
        </button>
        <span className="shrink-0 text-2xs text-muted-foreground group-hover/thread:hidden group-focus-within/thread:hidden">{shortAgo(new Date(latestActivity(thread)).toISOString(), now)}</span>
        <span className="hidden shrink-0 items-center gap-0.5 group-hover/thread:flex group-focus-within/thread:flex">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={resolved ? "Reopen" : "Resolve"}
                  loading={update.isPending}
                  onClick={() => update.mutate({ commentId: thread.root.id, resolved: !resolved })}
                />
              }
            >
              <HugeiconsIcon icon={resolved ? ArrowTurnBackwardIcon : Tick02Icon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>{resolved ? "Reopen" : "Resolve"}</TooltipContent>
          </Tooltip>
          <CommentMenu api={api} comment={thread.root} />
        </span>
      </div>

      <Message comment={thread.root} api={api} />
      {thread.replies.map((reply) => (
        <Message key={reply.id} comment={reply} api={api} />
      ))}

      {!resolved ? (
        <MentionField
          placeholder="Reply"
          shortcutHint={active ? "R" : undefined}
          focusSignal={focusSignal}
          onSubmit={async (body) => {
            try {
              await post.mutateAsync({ body, parentId: thread.root.id });
              return true;
            } catch {
              return false;
            }
          }}
        />
      ) : (
        <p className="text-2xs text-muted-foreground">Resolved{thread.root.resolvedBy ? ` by ${thread.root.resolvedBy.name}` : ""}</p>
      )}
    </div>
  );
}

function Message({ comment, api }: { comment: DesignComment; api: DesignApi }) {
  const { nameOf } = useMentionables();
  const chatId = chatForComment(comment);
  return (
    <div className="group/message flex gap-2">
      {comment.agent ? <AgentLogo agent={{ id: comment.agent.id, logo: comment.agent.id }} size={20} /> : <PersonMark name={comment.author.name} size={20} />}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs font-semibold text-foreground">{comment.agent?.name ?? comment.author.name}</span>
          {comment.agent ? <span className="truncate text-2xs text-muted-foreground">{agentFor(comment)}</span> : null}
          {comment.editedAt ? <span className="text-2xs text-muted-foreground">edited</span> : null}
          {comment.parentId ? (
            <span className="ml-auto hidden group-hover/message:flex group-focus-within/message:flex">
              <CommentMenu api={api} comment={comment} />
            </span>
          ) : null}
        </div>
        <CommentBody comment={comment} nameOf={nameOf} />
        {chatId ? (
          // The agent's chat, where it opens (shell/open-item.ts): beside the design in Files, else in Chats.
          <OpenLink
            item={{ kind: "chat", chat: { id: chatId } }}
            className="flex w-fit items-center gap-1 text-2xs font-medium text-link outline-none hover:underline focus-visible:underline"
          >
            Open the chat
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} className="size-3" />
          </OpenLink>
        ) : null}
      </div>
    </div>
  );
}

/** "for Alex", or "started by Claude Code for Alex" for an agent another agent started (features/swarms). */
function agentFor(comment: DesignComment): string {
  const lead = readLead(comment.lead);
  const first = comment.author.name.split(/\s+/)[0];
  return lead ? `started by ${lead.name} for ${first}` : `for ${first}`;
}

/** Delete, for the comment's author. */
function CommentMenu({ api, comment }: { api: DesignApi; comment: DesignComment }) {
  const { me, workspace } = useActiveWorkspace();
  const remove = useDeleteComment(workspace.id, api.design.nodeId);
  if (comment.author.id !== me.user.id || comment.agent) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" />}>
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuItem variant="destructive" onClick={() => remove.mutate(comment.id)}>
          <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
          {comment.parentId ? "Delete reply" : "Delete thread"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ResolvedRow({ thread, label, onOpen }: { thread: Thread; label: string; onOpen: () => void }) {
  const { nameOf } = useMentionables();
  const preview = plainBody(thread.root.body, nameOf);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-2 border-b border-border px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent/50"
    >
      <PinMark label={<CheckGlyph />} muted />
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {label} · {preview}
      </span>
      <span className="shrink-0 text-2xs text-muted-foreground">Resolved</span>
    </button>
  );
}

function CheckGlyph() {
  return <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} className="size-2.5" />;
}

/** The thread's number in a speech-bubble square, as its pin shows on the canvas. */
function PinMark({ label, active, muted }: { label: ReactNode; active?: boolean; muted?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-[18px] shrink-0 items-center justify-center rounded-[9px] rounded-bl-[2px] text-[10px] leading-3 font-bold",
        muted ? "bg-accent text-muted-foreground" : "bg-design-mark text-white",
        active && "ring-2 ring-design-mark/25",
      )}
    >
      {label}
    </span>
  );
}

/** Whether a thread's pin should show at all: unresolved, or resolved and kept in view by the filter. */
export function useShownThreads(nodeId: string): { threads: Thread[]; numbers: Map<string, number> } {
  const { workspace } = useActiveWorkspace();
  const ui = useCommentsUi(nodeId);
  const list = useQuery(commentsQuery(workspace.id, nodeId));
  const [empty] = useState<Thread[]>([]);
  const threads = list.data?.threads ?? empty;
  return useMemo(() => ({ threads: filterThreads(threads, ui.filter), numbers: numberThreads(threads) }), [threads, ui.filter]);
}
