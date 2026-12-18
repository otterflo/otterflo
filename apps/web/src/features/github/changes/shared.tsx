import { useEffect, useRef, type ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { DiffFile } from "@otterflo/diff";
import { Button } from "@otterflo/ui/components/button";
import { InformationCircleIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents/agent-logo";
import { personColor } from "@/lib/live/colors";
import { initials } from "@/lib/api/use-workspace";
import { timeAgo } from "@/features/tasks/format";
import { fileQuery } from "../api";
import { changesApi } from "./api";
import type { BranchCommit, ChangeSet, ChangesQuery, Conversation } from "./types";

/*
 * What G1's panel and G2's Code tab share: reading hidden lines and whole files for DiffView, the
 * "seen" mark after two seconds on screen, commit rows, and the quiet notes above a diff.
 */

/**
 * "Show N more lines": the new side's lines at the compared head, read from the repo (only once
 * GitHub has the head; a sandbox's turn has nothing to read them from).
 */
export function contextLoader(queryClient: QueryClient, workspaceId: string, set: Pick<ChangeSet, "mountId" | "head" | "pushed">) {
  if (!set.pushed) return undefined;
  return async (file: DiffFile, _side: "LEFT" | "RIGHT", from: number, to: number): Promise<string[]> => {
    const read = await queryClient.fetchQuery({ ...fileQuery(workspaceId, set.mountId, set.head.sha, file.path), staleTime: 5 * 60_000 });
    if (read.text === null) return [];
    const lines = read.text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    return lines.slice(from - 1, to);
  };
}

/** "Show diff" on a collapsed file: the same scope, that one file whole (only once GitHub has it). */
export function fileLoader(conversation: Conversation, set: Pick<ChangeSet, "mountId" | "pushed">, query: Exclude<ChangesQuery, { scope: "turns" } | { scope: "commits"; sha?: undefined }>) {
  if (!set.pushed) return undefined;
  return async (file: DiffFile): Promise<DiffFile> => {
    const whole = await changesApi.changeSet(conversation, set.mountId, { ...query, path: file.path });
    return whole.files.find((each) => each.path === file.path) ?? whole.files[0] ?? file;
  };
}

/** Tells the API the person saw the branch at `sha`, once a diff of it has been on screen for 2 seconds. */
export function useSeenAfter(mountId: string, branch: string | null | undefined, sha: string | null | undefined, enabled = true): void {
  const sent = useRef(new Set<string>());
  useEffect(() => {
    if (!enabled || !branch || !sha) return;
    const key = `${mountId}:${branch}:${sha}`;
    if (sent.current.has(key)) return;
    const timer = setTimeout(() => {
      sent.current.add(key);
      void changesApi.seen(mountId, { branch, sha }).catch(() => sent.current.delete(key));
    }, 2_000);
    return () => clearTimeout(timer);
  }, [mountId, branch, sha, enabled]);
}

/** A quiet note above a diff: "Includes changes not on GitHub yet". */
export function DiffNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex shrink-0 items-center gap-2 border-b border-border bg-sidebar px-4 py-2 text-[12px] leading-4 text-muted-foreground", className)}>
      <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/** A diff that couldn't load: why, and Try again. */
export function DiffLoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const message = error instanceof Error ? error.message : "The changes didn't load.";
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center" role="alert">
      <p className="max-w-sm text-xs text-muted-foreground">{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** While a diff loads. */
export function DiffLoading() {
  return (
    <div className="flex flex-col gap-2 p-4" aria-busy="true" aria-label="Loading the changes">
      {[180, 320, 280, 240].map((width, index) => (
        <div key={index} className="h-3 animate-pulse rounded bg-muted" style={{ width }} />
      ))}
    </div>
  );
}

/** A commit's author: the agent's tile for a turn's commit, a person's initials otherwise. */
export function CommitAvatar({ author }: { author: BranchCommit["author"] }) {
  if (author.agent) return <AgentLogo agent={{ id: author.agent.id }} size={18} />;
  let hash = 0;
  for (const char of author.name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return (
    <span aria-hidden className="flex size-[18px] shrink-0 items-center justify-center rounded-full text-[8px] leading-[10px] font-semibold text-white" style={{ backgroundColor: personColor(Math.abs(hash)) }}>
      {initials(author.name).slice(0, 2)}
    </span>
  );
}

/** "Otterflo" for an agent's commit, the person's first name otherwise. */
export function commitBy(author: BranchCommit["author"]): string {
  return author.agent ? author.agent.name : (author.name.split(/\s+/)[0] ?? author.name);
}

/** "2h", "25m": a commit's age in a list. */
export function shortAgo(iso: string, now: Date = new Date()): string {
  const age = now.getTime() - new Date(iso).getTime();
  if (Number.isNaN(age)) return "";
  const minutes = Math.floor(age / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return timeAgo(iso, now);
}

/** A commit of the branch: avatar, subject, "e52b8aa · Sam · 25m", and its new-to-you dot. */
export function CommitRow({ commit, selected = false, onSelect, now }: { commit: BranchCommit; selected?: boolean; onSelect: () => void; now?: Date }) {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className={cn("flex w-full items-start gap-2 rounded-[6px] py-[7px] pr-1.5 pl-2 text-left outline-none", selected ? "bg-tint" : "hover:bg-accent focus-visible:bg-accent")}
    >
      <CommitAvatar author={commit.author} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn("truncate text-xs", selected ? "text-primary" : "text-foreground")}>{commit.subject}</span>
        <span className="truncate text-[12px] leading-4 text-muted-foreground">
          <span className="font-mono">{commit.sha.slice(0, 7)}</span> · {commitBy(commit.author)} · {shortAgo(commit.date, now)}
          {commit.pushed ? null : <span> · not on GitHub yet</span>}
        </span>
      </span>
      <span className="flex h-[18px] w-2 shrink-0 items-center justify-center">
        {commit.newToYou ? <span aria-label="New to you" title="New to you" className="size-1.5 rounded-full bg-primary" /> : null}
      </span>
    </button>
  );
}
