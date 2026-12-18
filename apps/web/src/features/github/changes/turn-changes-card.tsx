import { useEffect, useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DiffFileSummary, DiffStats } from "@otterflo/diff";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { changesTabId } from "@/features/files/page-tabs";
import { FileIcon } from "@/features/files/file-icon";
import { DiffStat } from "@/features/diff";
import { count, splitPath } from "@/features/diff/model";
import { useMeEvent, useMeEventsConnected } from "@/lib/live/me-events";
import { useOpenItem } from "@/shell/use-open-item";
import { chatBranchesQuery, useOpenChatPullRequest } from "../api";
import { TurnBranchStrip } from "../chat-branches";
import { openedText } from "../format";
import { applyChangesUpdated, changesKeys, runChangesQuery } from "./api";
import { focusChanges, useShownChangesFile } from "./focus";
import type { GitChangesEvent, GithubChangesUpdated, MoreFiles, TurnRepoChanges, TurnUndo } from "./types";
import { UndoStateLine } from "./undo";
import { undone } from "./words";

/*
 * G1's summary under a chat answer (contracts/git-changes.md, "Web surfaces"): one card per repo the
 * turn changed, "acme/api / otterflo/chat-rate-limit · 3 files +48 −6", a row per file (at most 8,
 * then "and 4 more"), each opening the changes panel beside the chat at that file, and under it the
 * repo's branch strip. An undone turn says so instead of coloring its rows.
 */

/** What a card shows of one repo: the run event's, or the API's fuller row. */
export interface TurnRepoSummary {
  mountId: string;
  repo: string;
  path: string;
  branch: string;
  baseBranch: string;
  stats: DiffStats;
  files: readonly DiffFileSummary[];
  moreFiles: MoreFiles;
  undo?: TurnUndo | null;
}

/** Rows a card lists before "and N more". */
export const CARD_ROWS = 8;

/** The run's repos per turn: the API's rows where it answered, the events' for the rest, by turn. */
export function mergeTurnRepos(
  events: readonly GitChangesEvent[],
  rest: readonly { turn: number; repos: readonly TurnRepoChanges[] }[] | undefined,
): Array<{ turn: number; repo: TurnRepoSummary & Partial<Pick<TurnRepoChanges, "canUndo" | "pushed" | "commitCount">> }> {
  const out = new Map<string, { turn: number; repo: TurnRepoSummary & Partial<TurnRepoChanges> }>();
  for (const event of events) out.set(`${event.turn}:${event.mountId}`, { turn: event.turn, repo: event });
  for (const turn of rest ?? []) for (const repo of turn.repos) out.set(`${turn.turn}:${repo.mountId}`, { turn: turn.turn, repo });
  return [...out.values()].sort((a, b) => a.turn - b.turn || a.repo.repo.localeCompare(b.repo.repo));
}

/** Under a chat answer: what each of the run's turns changed, live from its events. */
export function RunChangesSummary({
  runId,
  chatId,
  events,
  personId,
  viewerId,
}: {
  runId: string;
  chatId: string | null;
  events: readonly GitChangesEvent[];
  /** The run's person: only they open pull requests here and fix undos. */
  personId: string | null;
  viewerId: string;
}) {
  const queryClient = useQueryClient();
  const live = useMeEventsConnected();
  // The chat's branches (one read for every run in it): a run's changes are read only once the chat has one, or its events say so.
  const branches = useQuery({ ...chatBranchesQuery(chatId ?? ""), enabled: Boolean(chatId) });
  const rest = useQuery({ ...runChangesQuery(runId, { poll: !live }), enabled: events.length > 0 || Boolean(branches.data?.length) });
  const opener = useOpenItem();
  const openPull = useOpenChatPullRequest(chatId ?? "");
  // A new turn's event: read the run's rows again (its undo and whether it may be undone).
  useEffect(() => {
    if (events.length) void queryClient.invalidateQueries({ queryKey: changesKeys.run(runId) });
  }, [events.length, runId, queryClient]);
  useMeEvent<GithubChangesUpdated>("github.changes.updated", (event) => {
    if (event.runId === runId || (chatId && event.chatId === chatId)) applyChangesUpdated(queryClient, event);
    // A chat's first turn makes its branch: read the strip again so the run's changes are read.
    if (chatId && event.chatId === chatId && !branches.data?.length) void queryClient.invalidateQueries({ queryKey: chatBranchesQuery(chatId).queryKey });
  });

  const cards = useMemo(() => mergeTurnRepos(events, rest.data?.turns), [events, rest.data]);
  if (cards.length === 0) return null;
  const mine = personId !== null && personId === viewerId;
  return (
    <div className="flex flex-col gap-2" data-slot="run-changes">
      {cards.map(({ turn, repo }) => {
        const tabId = changesTabId(runId, turn, repo.mountId);
        const branch = branches.data?.find((each) => each.mountId === repo.mountId) ?? null;
        const open = (path: string | null) => {
          if (path) focusChanges(tabId, path);
          opener.open({ kind: "changes", runId, turn, mountId: repo.mountId }, { chat: chatId });
        };
        return (
          <TurnChangesCardFor
            key={tabId}
            tabId={tabId}
            repo={repo}
            runId={runId}
            turn={turn}
            canAct={mine}
            onOpenFile={open}
            strip={
              branch ? (
                <TurnBranchStrip
                  branch={branch}
                  canAct={mine}
                  opening={openPull.isPending && openPull.variables === repo.mountId}
                  onOpen={() =>
                    openPull.mutate(repo.mountId, {
                      onSuccess: (result) => toast.success(openedText(result)),
                      onError: (error) => toast.error("Couldn't open the pull request", { description: error.message }),
                    })
                  }
                  onOpenPull={(number) => opener.open({ kind: "pull", mountId: repo.mountId, number, repo: repo.repo }, { chat: chatId })}
                />
              ) : null
            }
          />
        );
      })}
    </div>
  );
}

/** A card that tints the row of the file its panel shows. */
function TurnChangesCardFor(props: Omit<TurnChangesCardProps, "selectedPath"> & { tabId: string }) {
  const shown = useShownChangesFile(props.tabId);
  return <TurnChangesCard {...props} selectedPath={shown} />;
}

export interface TurnChangesCardProps {
  repo: TurnRepoSummary;
  runId: string;
  turn: number;
  /** The file its panel shows now: tinted. */
  selectedPath?: string | null;
  /** The run's person: Ask Otterflo to fix and Try again on an undo. */
  canAct?: boolean;
  onOpenFile: (path: string | null) => void;
  /** The repo's branch strip (`TurnBranchStrip`). */
  strip?: ReactNode;
}

export function TurnChangesCard({ repo, runId, turn, selectedPath = null, canAct = false, onOpenFile, strip }: TurnChangesCardProps) {
  const gone = undone(repo.undo);
  const rows = repo.files.slice(0, CARD_ROWS);
  const more = repo.files.length - rows.length + repo.moreFiles.count;
  const files = repo.stats.files;
  return (
    <section aria-label={`Changes in ${repo.repo}`} className="mt-1.5 flex flex-col self-stretch border-y border-border text-[12px] leading-4" data-slot="turn-changes-card">
      <button
        type="button"
        onClick={() => onOpenFile(repo.files[0]?.path ?? null)}
        className="flex h-10 shrink-0 items-center gap-2 rounded-[6px] px-2 text-left outline-none hover:bg-accent/60 focus-visible:bg-accent/60"
      >
        <BranchMark />
        <span className="shrink-0 text-xs font-medium text-foreground">{repo.repo}</span>
        <span aria-hidden className="shrink-0 text-xs text-[#A3AAB8]">
          /
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{repo.branch}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {count(files)} {files === 1 ? "file" : "files"}
        </span>
        <DiffStat additions={repo.stats.additions} deletions={repo.stats.deletions} size="md" columns zeros className={cn("gap-2", gone && "opacity-50 grayscale")} />
      </button>
      {repo.undo ? <UndoStateLine undo={repo.undo} target={{ runId, turn, mountId: repo.mountId, repo: repo.repo }} canAct={canAct} className="px-2 pb-2" /> : null}
      <ul className="flex flex-col gap-px pb-1.5">
        {rows.map((file) => {
          const selected = file.path === selectedPath;
          const { folder, name } = splitPath(file.path);
          return (
            <li key={file.path}>
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                onClick={() => onOpenFile(file.path)}
                title={file.path}
                className={cn(
                  "flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left outline-none",
                  selected ? "bg-tint" : "hover:bg-accent focus-visible:bg-accent",
                )}
              >
                <FileIcon name={name} className={cn("size-4 shrink-0", selected && "text-primary")} />
                <span className={cn("min-w-0 flex-1 truncate text-xs", gone ? "text-muted-foreground" : selected ? "text-primary" : "text-foreground")}>
                  {folder ? <span className={selected ? "text-[#5A7FD6] dark:text-primary/70" : "text-muted-foreground"}>{folder}</span> : null}
                  {name}
                </span>
                <DiffStat additions={file.additions} deletions={file.deletions} columns zeros className={cn("gap-2", gone && "opacity-50 grayscale")} />
              </button>
            </li>
          );
        })}
        {more > 0 ? (
          <li>
            <button type="button" onClick={() => onOpenFile(null)} className="flex h-[30px] w-full items-center rounded-[6px] px-2 pl-8 text-left text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent">
              and {count(more)} more
            </button>
          </li>
        ) : null}
      </ul>
      {strip}
    </section>
  );
}

function BranchMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4 shrink-0 text-muted-foreground">
      <path d="M6 3v12M18 9a9 9 0 0 1-9 9" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="18" cy="6" r="3" fill="none" stroke="currentColor" strokeWidth={1.7} />
      <circle cx="6" cy="18" r="3" fill="none" stroke="currentColor" strokeWidth={1.7} />
    </svg>
  );
}

