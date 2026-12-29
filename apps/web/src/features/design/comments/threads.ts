/*
 * Comment threads on a design (contracts/design.md, "Comments"; W109): the shapes the API sends,
 * how the panel groups, counts, numbers and labels them, and how a posted comment goes into the
 * list before the next fetch.
 */

/** Where a pin sits: px from the element's top-left corner (the artboard's without `oid`). */
export interface CommentAnchor {
  artboard: string;
  oid?: string | null;
  x: number;
  y: number;
}

/** A mention as the API lists it. */
export interface CommentMention {
  type: "user" | "agent";
  id: string;
  name?: string | null;
}

export interface DesignComment {
  id: string;
  nodeId: string;
  parentId: string | null;
  anchor: CommentAnchor | null;
  body: string;
  /** Who wrote it: the person an agent wrote it for. `id` is null for a deleted account. */
  author: { id: string | null; name: string };
  agent: { id: string; name: string } | null;
  /** The run whose token wrote it, and that run's lead's agent when another run started it (contracts/design.md, "Comments"). Older servers send neither. */
  runId?: string | null;
  lead?: { agent: { id: string; name: string } } | null;
  mentions: (CommentMention | string)[];
  resolvedAt: string | null;
  resolvedBy: { id: string | null; name: string } | null;
  /** The chat this comment's agent mention started; on a root, the thread's latest one. */
  chatId?: string | null;
  createdAt: string;
  editedAt: string | null;
}

export interface Thread {
  root: DesignComment;
  replies: DesignComment[];
}

export interface ThreadCounts {
  open: number;
  resolved: number;
}

export interface CommentsList {
  threads: Thread[];
  counts: ThreadCounts;
}

export type ThreadFilter = "all" | "open" | "resolved";

export const isResolved = (thread: Thread) => Boolean(thread.root.resolvedAt);

const time = (iso: string | null | undefined) => {
  const value = iso ? new Date(iso).getTime() : NaN;
  return Number.isNaN(value) ? 0 : value;
};

/** When anything last happened in a thread. */
export function latestActivity(thread: Thread): number {
  let latest = Math.max(time(thread.root.createdAt), time(thread.root.editedAt), time(thread.root.resolvedAt));
  for (const reply of thread.replies) latest = Math.max(latest, time(reply.createdAt), time(reply.editedAt));
  return latest;
}

export function countThreads(threads: readonly Thread[]): ThreadCounts {
  let resolved = 0;
  for (const thread of threads) if (isResolved(thread)) resolved++;
  return { open: threads.length - resolved, resolved };
}

/** "2 open · 1 resolved". */
export function countsLabel(counts: ThreadCounts): string {
  if (counts.open === 0 && counts.resolved === 0) return "None yet";
  if (counts.resolved === 0) return `${counts.open} open`;
  return `${counts.open} open · ${counts.resolved} resolved`;
}

/** "3 comments": the open threads, on top of the design. */
export function openCommentsLabel(open: number): string {
  if (open === 0) return "Comments";
  return open === 1 ? "1 comment" : `${open} comments`;
}

/**
 * Pin numbers: by when each thread started, oldest first, so a number stays with its thread as
 * replies come in and other threads are resolved.
 */
export function numberThreads(threads: readonly Thread[]): Map<string, number> {
  const ordered = [...threads].sort((a, b) => time(a.root.createdAt) - time(b.root.createdAt) || a.root.id.localeCompare(b.root.id));
  return new Map(ordered.map((thread, index) => [thread.root.id, index + 1]));
}

/** The threads a filter shows: open ones first, then resolved, each by latest activity. */
export function filterThreads(threads: readonly Thread[], filter: ThreadFilter): Thread[] {
  const kept = threads.filter((thread) => (filter === "all" ? true : filter === "open" ? !isResolved(thread) : isResolved(thread)));
  return kept.sort((a, b) => Number(isResolved(a)) - Number(isResolved(b)) || latestActivity(b) - latestActivity(a));
}

export interface AnchorNames {
  artboard: string | null;
  layer: string | null;
}

/** "Story · Logo shapes", "LinkedIn post", or "Whole design" for a comment without a pin. */
export function anchorLabel(anchor: CommentAnchor | null, names: (anchor: CommentAnchor) => AnchorNames): string {
  if (!anchor) return "Whole design";
  const { artboard, layer } = names(anchor);
  const board = artboard ?? "Removed artboard";
  return layer && anchor.oid ? `${board} · ${layer}` : board;
}

/** "now", "4m", "2h", "3d", then "Nov 28": the panel's short times. */
export function shortAgo(iso: string | null | undefined, now: Date = new Date()): string {
  const then = time(iso);
  if (!then) return "";
  const seconds = Math.max(0, Math.round((now.getTime() - then) / 1000));
  if (seconds < 45) return "now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d`;
  const date = new Date(then);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

/** A comment the person just posted or changed, put into the list before the next fetch. */
export function upsertComment(list: CommentsList, comment: DesignComment): CommentsList {
  let threads: Thread[];
  if (comment.parentId) {
    threads = list.threads.map((thread) => {
      if (thread.root.id !== comment.parentId) return thread;
      const at = thread.replies.findIndex((reply) => reply.id === comment.id);
      const replies = at === -1 ? [...thread.replies, comment] : thread.replies.map((reply) => (reply.id === comment.id ? comment : reply));
      return { ...thread, replies };
    });
  } else if (list.threads.some((thread) => thread.root.id === comment.id)) {
    threads = list.threads.map((thread) => (thread.root.id === comment.id ? { ...thread, root: comment } : thread));
  } else {
    threads = [{ root: comment, replies: [] }, ...list.threads];
  }
  return { threads, counts: countThreads(threads) };
}

/** A deleted comment taken out; deleting a root takes its thread. */
export function removeComment(list: CommentsList, commentId: string): CommentsList {
  const threads = list.threads
    .filter((thread) => thread.root.id !== commentId)
    .map((thread) => (thread.replies.some((reply) => reply.id === commentId) ? { ...thread, replies: thread.replies.filter((reply) => reply.id !== commentId) } : thread));
  return { threads, counts: countThreads(threads) };
}

/** The mentions a comment lists, read whether the API sends objects or `user:<id>` strings. */
export function commentMentions(comment: Pick<DesignComment, "mentions">): CommentMention[] {
  const result: CommentMention[] = [];
  for (const item of comment.mentions ?? []) {
    if (typeof item === "string") {
      const match = /^(user|agent):(.+)$/.exec(item);
      if (match) result.push({ type: match[1] as CommentMention["type"], id: match[2]! });
    } else if (item && (item.type === "user" || item.type === "agent") && typeof item.id === "string") {
      result.push(item);
    }
  }
  return result;
}

/** The chat an agent mention in this comment started, or null when it mentions no agent. */
export function chatForComment(comment: Pick<DesignComment, "mentions" | "chatId">): string | null {
  if (!comment.chatId) return null;
  return commentMentions(comment).some((mention) => mention.type === "agent") ? comment.chatId : null;
}
