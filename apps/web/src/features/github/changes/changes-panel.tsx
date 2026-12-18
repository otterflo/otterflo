import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DiffFile } from "@otterflo/diff";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ArrowDown01Icon, ArrowLeft01Icon, Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useMeEvent, useMeEventsConnected } from "@/lib/live/me-events";
import { filesStore } from "@/features/files/files-store";
import { changesTabId } from "@/features/files/page-tabs";
import { useOpenItem } from "@/shell/use-open-item";
import { DiffView, Segmented, useDiffLayout, type DiffLayout } from "@/features/diff";
import { count } from "@/features/diff/model";
import { applyChangesUpdated, changeSetQuery, changesKeys, commitsQuery, runChangesQuery } from "./api";
import { setShownChangesFile, takeWantedChangesFile, useWantedChangesFile } from "./focus";
import { CommitRow, contextLoader, DiffLoadError, DiffLoading, DiffNote, fileLoader, useSeenAfter } from "./shared";
import type { BranchCommits, ChangeSet, Conversation, GithubChangesUpdated, RunChanges, TurnRepoChanges, TurnUndo, UndoAbility } from "./types";
import { UndoStateLine, UndoTurnButton, type UndoTarget } from "./undo";

/*
 * G1's changes panel (contracts/git-changes.md, "Web surfaces"): beside the chat, in the pane where
 * a file would open, a `changes:<runId>:<turn>:<mountId>` tab. This turn, Whole branch and Commits;
 * Unified or Split; Undo this turn on This turn for the run's person; every file stacked in one
 * DiffView with "1 of 3". It reads again when the person's event stream says the branch moved, and
 * every 15 seconds while that stream is down.
 */

export type PanelScope = "turn" | "branch" | "commits";

/** The conversation a run belongs to, for its branch's routes. */
export function conversationOf(run: Pick<RunChanges, "chatId" | "taskId" | "workspaceId"> | undefined): Conversation | null {
  if (!run) return null;
  if (run.chatId) return { kind: "chat", chatId: run.chatId };
  if (run.taskId) return { kind: "task", taskId: run.taskId, workspaceId: run.workspaceId };
  return null;
}

/** A read that may still be on its way, or failed. */
export interface Loaded<T> {
  data: T | null;
  error: unknown;
  retry: () => void;
}

const loaded = <T,>(query: { data: T | undefined; isError: boolean; error: unknown; refetch: () => unknown }): Loaded<T> => ({
  data: query.data ?? null,
  error: query.isError ? query.error : null,
  retry: () => void query.refetch(),
});

const NO_CONVERSATION: Conversation = { kind: "chat", chatId: "" };

export function ChangesPanel({ runId, turn, mountId }: { runId: string; turn: number; mountId: string }) {
  const tabId = changesTabId(runId, turn, mountId);
  const { workspace, me } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const live = useMeEventsConnected();
  const opener = useOpenItem();
  const run = useQuery(runChangesQuery(runId));
  const conversation = conversationOf(run.data);
  const repos = run.data?.turns.find((each) => each.turn === turn)?.repos ?? [];
  const repo = repos.find((each) => each.mountId === mountId) ?? null;

  const [scope, setScope] = useState<PanelScope>("turn");
  const [layout, setLayout] = useDiffLayout();
  const [active, setActive] = useState<string | null>(null);
  const [sha, setSha] = useState<string | null>(null);

  // A row of the summary card asked for a file: show it, in This turn.
  const wanted = useWantedChangesFile(tabId);
  useEffect(() => {
    if (!wanted) return;
    setScope((previous) => (previous === "commits" ? "turn" : previous));
    setActive(wanted);
    takeWantedChangesFile(tabId);
  }, [wanted, tabId]);
  useEffect(() => setShownChangesFile(tabId, scope === "turn" ? active : null), [tabId, active, scope]);
  useEffect(() => () => setShownChangesFile(tabId, null), [tabId]);

  useMeEvent<GithubChangesUpdated>("github.changes.updated", (event) => {
    if (event.mountId === mountId || event.runId === runId) applyChangesUpdated(queryClient, event);
  });
  // Back from a dropped stream: what it missed reads again.
  useEffect(() => {
    if (live && conversation) void queryClient.invalidateQueries({ queryKey: changesKeys.branch(conversation, mountId) });
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps

  const poll = { poll: !live };
  const on = conversation ?? NO_CONVERSATION;
  const turnSet = useQuery({ ...changeSetQuery(on, mountId, { scope: "turn", runId, turn }, poll), enabled: Boolean(conversation) && scope === "turn" });
  const branchSet = useQuery({ ...changeSetQuery(on, mountId, { scope: "branch" }, poll), enabled: Boolean(conversation) && scope === "branch" });
  const commits = useQuery({ ...commitsQuery(on, mountId, poll), enabled: Boolean(conversation) && scope === "commits" });
  const commitSet = useQuery({ ...changeSetQuery(on, mountId, { scope: "commits", sha: sha ?? "" }, poll), enabled: Boolean(conversation) && scope === "commits" && Boolean(sha) });

  const shown = scope === "turn" ? turnSet : scope === "branch" ? branchSet : commitSet;
  const set = scope === "commits" && !sha ? null : (shown.data ?? null);
  useSeenAfter(mountId, set?.branch, set?.head.sha, Boolean(set));

  const info = turnSet.data?.turn ?? null;
  const personId = info?.person.userId ?? null;
  const query = scope === "turn" ? ({ scope: "turn", runId, turn } as const) : scope === "branch" ? ({ scope: "branch" } as const) : ({ scope: "commits", sha: sha ?? "" } as const);
  const loadContext = useMemo(() => (set ? contextLoader(queryClient, workspace.id, set) : undefined), [queryClient, workspace.id, set]);
  const loadFile = useMemo(() => (set && conversation ? fileLoader(conversation, set, query) : undefined), [set, conversation, query.scope, sha]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ChangesPanelView
      scope={scope}
      onScope={(next) => {
        setScope(next);
        if (next !== "commits") setSha(null);
      }}
      layout={layout}
      onLayout={setLayout}
      repos={repos}
      mountId={mountId}
      onPickRepo={(other) => opener.open({ kind: "changes", runId, turn, mountId: other }, { chat: run.data?.chatId })}
      target={{ runId, turn, mountId, repo: repo?.repo ?? turnSet.data?.repo ?? "", branch: repo?.branch ?? turnSet.data?.branch ?? "", files: repo?.stats.files ?? turnSet.data?.stats.files ?? 0 }}
      ability={info?.canUndo ?? repo?.canUndo ?? null}
      undo={info?.undo ?? repo?.undo ?? null}
      othersRun={personId !== null && personId !== me.user.id}
      isPerson={personId !== null && personId === me.user.id}
      run={{ data: run.data ?? null, error: run.isError ? run.error : null, retry: () => void run.refetch(), pending: run.isPending }}
      noConversation={Boolean(run.data) && !conversation}
      set={scope === "commits" && !sha ? null : loaded(shown)}
      commits={scope === "commits" && !sha ? loaded(commits) : null}
      sha={sha}
      onSha={setSha}
      commitSubject={commitSet.data?.commit?.subject ?? null}
      active={active}
      onActive={setActive}
      loadContext={loadContext}
      loadFile={loadFile}
      onClose={() => filesStore(workspace.id).closeFile(tabId)}
    />
  );
}

export interface ChangesPanelViewProps {
  scope: PanelScope;
  onScope: (scope: PanelScope) => void;
  layout: DiffLayout;
  onLayout: (layout: DiffLayout) => void;
  /** The repos the turn changed: a menu when there are several. */
  repos: readonly TurnRepoChanges[];
  mountId: string;
  onPickRepo: (mountId: string) => void;
  target: UndoTarget;
  ability: UndoAbility | null;
  undo: TurnUndo | null;
  /** Someone else's run: no Undo here. */
  othersRun: boolean;
  /** The run's person: they may fix or try an undo again. */
  isPerson: boolean;
  run: { data: RunChanges | null; error: unknown; retry: () => void; pending: boolean };
  noConversation: boolean;
  /** The diff of the scope, or null on the Commits list. */
  set: Loaded<ChangeSet> | null;
  /** The Commits list, or null while a commit's diff shows. */
  commits: Loaded<BranchCommits> | null;
  sha: string | null;
  onSha: (sha: string | null) => void;
  commitSubject: string | null;
  active: string | null;
  onActive: (path: string) => void;
  loadContext?: (file: DiffFile, side: "LEFT" | "RIGHT", from: number, to: number) => Promise<string[]>;
  loadFile?: (file: DiffFile) => Promise<DiffFile>;
  onClose: () => void;
}

export function ChangesPanelView(props: ChangesPanelViewProps) {
  const { scope, layout, repos, mountId, ability, undo, set } = props;
  const repo = repos.find((each) => each.mountId === mountId) ?? null;
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col" data-slot="changes-panel">
      {/*
        One 40px row in a pane as wide as G1's (600px). A narrower pane (the workbench opens it
        at 500px beside a chat at 1440px) puts the right-hand group on a second row, right-aligned,
        rather than cutting Undo this turn and Close off.
      */}
      <div
        data-slot="changes-panel-toolbar"
        className="flex min-h-10 min-w-0 shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-border bg-sidebar px-2 py-1.5"
      >
        <Segmented
          label="What to show"
          value={scope}
          onChange={props.onScope}
          options={[
            { value: "turn", label: "This turn" },
            { value: "branch", label: "Whole branch" },
            { value: "commits", label: "Commits" },
          ]}
        />
        <div data-slot="changes-panel-actions" className="ml-auto flex min-w-0 items-center gap-1.5">
          {repos.length > 1 && repo ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="sm" aria-label="Pick a repo" className="max-w-40 min-w-16 shrink" />}>
                <span className="min-w-0 truncate">{repo.repo}</span>
                <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {repos.map((other) => (
                  <DropdownMenuItem key={other.mountId} onClick={() => props.onPickRepo(other.mountId)}>
                    {other.repo}
                    <span className="ml-auto pl-4 text-muted-foreground">{count(other.stats.files)} files</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <Segmented
            label="Layout"
            size="sm"
            value={layout}
            onChange={props.onLayout}
            options={[
              { value: "unified", label: "Unified" },
              { value: "split", label: "Split" },
            ]}
          />
          {/* This turn only; hidden on someone else's run; disabled with why when it can't be undone now. */}
          {scope === "turn" && ability && !undo ? <UndoTurnButton target={props.target} ability={ability} hidden={props.othersRun} /> : null}
          <Button variant="ghost" size="icon" aria-label="Close" onClick={props.onClose}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden className="size-[13px]" />
          </Button>
        </div>
      </div>

      {scope === "turn" && undo ? (
        <div className="shrink-0 border-b border-border px-4 py-2">
          <UndoStateLine undo={undo} target={props.target} canAct={props.isPerson} />
        </div>
      ) : null}

      {props.run.error ? (
        <DiffLoadError error={props.run.error} onRetry={props.run.retry} />
      ) : props.noConversation ? (
        <DiffLoadError error={new Error("These changes aren't part of a chat or a task you can open.")} onRetry={props.run.retry} />
      ) : props.commits ? (
        <CommitList commits={props.commits} onSelect={props.onSha} />
      ) : (
        <>
          {scope === "commits" && props.sha ? (
            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-2">
              <Button variant="ghost" size="sm" onClick={() => props.onSha(null)}>
                <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} data-icon="inline-start" aria-hidden />
                All commits
              </Button>
              <span className="min-w-0 truncate text-xs text-foreground">{props.commitSubject ?? ""}</span>
              <span className="shrink-0 font-mono text-[12px] text-muted-foreground">{props.sha.slice(0, 7)}</span>
            </div>
          ) : null}
          {set?.error ? (
            <DiffLoadError error={set.error} onRetry={set.retry} />
          ) : !set?.data ? (
            <DiffLoading />
          ) : (
            <>
              {set.data.scope === "branch" && !set.data.pushed ? <DiffNote>Includes changes not on GitHub yet</DiffNote> : null}
              <DiffView
                files={set.data.files}
                layout={layout}
                navigation
                activePath={props.active}
                onActivePathChange={props.onActive}
                loadContext={props.loadContext}
                loadFile={props.loadFile}
                emptyText={set.data.scope === "turn" ? "This turn changed nothing here" : "No changes"}
              />
              {set.data.moreFiles.count > 0 ? <DiffNote className="border-t border-b-0">And {count(set.data.moreFiles.count)} more files not shown here</DiffNote> : null}
            </>
          )}
        </>
      )}
    </div>
  );
}

function CommitList({ commits, onSelect }: { commits: Loaded<BranchCommits>; onSelect: (sha: string) => void }) {
  const now = new Date();
  if (commits.error) return <DiffLoadError error={commits.error} onRetry={commits.retry} />;
  if (!commits.data) return <DiffLoading />;
  const { commits: list, total } = commits.data;
  if (list.length === 0) return <div className="flex flex-1 items-center justify-center p-8 text-xs text-muted-foreground">No commits on this branch yet</div>;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
      {list.map((commit) => (
        <CommitRow key={commit.sha} commit={commit} onSelect={() => onSelect(commit.sha)} now={now} />
      ))}
      {total > list.length ? <p className="px-2 py-2 text-[12px] text-muted-foreground">And {count(total - list.length)} older commits</p> : null}
    </div>
  );
}
