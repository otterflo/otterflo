import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { OtterAgentIcon } from "@otterflo/ui/components/agent-tile";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import {
  Alert02Icon,
  ArrowDown01Icon,
  CancelCircleIcon,
  Clock01Icon,
  GitBranchIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  HugeiconsIcon,
  InformationCircleIcon,
  Loading03Icon,
  RefreshIcon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { errorText } from "./api";
import { GithubMark, StateMark, WriteError } from "./bits";
import { usePullScope, useRefresh, useSetPage } from "./context";
import {
  autoMergeText,
  canMergeNow,
  conflictFilesText,
  lineTone,
  mainMethod,
  mergeBoxView,
  methodButton,
  methodChoices,
  methodLabel,
  rememberMethod,
  SHOWS_MERGE_BUTTON,
  type MergeTone,
} from "./format";
import { FixWithOtterflo } from "./rail";
import type { MergeBox as MergeBoxShape, MergeMethod } from "./types";

/*
 * The merge box (G4, and the side frame "G4 · Merge box · Other states"): a mark for the state,
 * its title, the status lines, and what can be done now. The merge button is a split button whose
 * main action is the method last used in this repo; its menu lists only the methods the repo
 * allows. "Merge when checks pass" shows only while checks run and the repo allows auto-merge.
 */

const TILE: Record<MergeTone, string> = {
  success: "bg-callout-tip text-success",
  warning: "bg-callout-warning text-warning",
  destructive: "bg-callout-caution text-destructive",
  muted: "bg-muted text-muted-foreground",
  merged: "bg-callout-important text-important",
};

function StateIcon({ state }: { state: MergeBoxShape["state"] }) {
  const icon =
    state === "behind"
      ? GitBranchIcon
      : state === "conflicts"
        ? Alert02Icon
        : state === "checks_failed"
          ? CancelCircleIcon
          : state === "checks_pending" || state === "review_required"
            ? Clock01Icon
            : state === "draft"
              ? GitPullRequestDraftIcon
              : state === "closed"
                ? GitPullRequestClosedIcon
                : state === "unknown"
                  ? Loading03Icon
                  : GitMergeIcon;
  return <HugeiconsIcon icon={icon} strokeWidth={1.8} aria-hidden className={cn("size-[18px]", state === "unknown" && "animate-spin")} />;
}

export function MergeBox() {
  const { api, where, page } = usePullScope();
  const refresh = useRefresh();
  const setPage = useSetPage();
  const merge = page.merge;
  const view = mergeBoxView(page);
  const [method, setMethod] = useState<MergeMethod | null>(() => mainMethod(where.mountId, merge.methods));
  useEffect(() => {
    if (method === null || !merge.methods.includes(method)) setMethod(mainMethod(where.mountId, merge.methods));
  }, [merge.methods, method, where.mountId]);

  const afterHeadMoved = (error: unknown) => {
    if (isApiError(error, "head_moved")) refresh(["header", "files", "merge", "timeline"]);
  };
  const doMerge = useMutation({
    mutationFn: ({ prefer }: { prefer?: "app" }) => api.merge(where.mountId, where.number, { method: method!, sha: page.headSha, ...(prefer ? { prefer } : {}) }),
    onSuccess: () => {
      rememberMethod(where.mountId, method!);
      refresh(["header", "merge", "timeline"]);
      toast.success(`Merged #${page.number}`);
    },
    onError: afterHeadMoved,
  });
  const autoOn = useMutation({
    mutationFn: ({ prefer }: { prefer?: "app" }) => api.autoMergeOn(where.mountId, where.number, { method: method!, sha: page.headSha, ...(prefer ? { prefer } : {}) }),
    onSuccess: ({ autoMerge }) => {
      setPage({ ...page, merge: { ...merge, autoMerge } });
      refresh(["merge", "timeline"]);
    },
    onError: afterHeadMoved,
  });
  const autoOff = useMutation({
    mutationFn: ({ prefer }: { prefer?: "app" }) => api.autoMergeOff(where.mountId, where.number, prefer ? { prefer } : {}),
    onSuccess: ({ autoMerge }) => {
      setPage({ ...page, merge: { ...merge, autoMerge } });
      refresh(["merge", "timeline"]);
    },
  });
  const update = useMutation({
    mutationFn: ({ prefer }: { prefer?: "app" }) => api.updateBranch(where.mountId, where.number, { sha: page.headSha, ...(prefer ? { prefer } : {}) }),
    onSuccess: () => {
      toast.success(`Updating ${page.headBranch} from ${page.baseBranch}`);
      refresh(["header", "files", "merge", "timeline", "checks"]);
    },
    onError: afterHeadMoved,
  });
  const state = useMutation({
    mutationFn: ({ to, prefer }: { to: "open" | "closed"; prefer?: "app" }) => api.update(where.mountId, where.number, { state: to, ...(prefer ? { prefer } : {}) }),
    onSuccess: (next) => {
      setPage(next);
      refresh(["timeline"]);
    },
  });
  const fixConflicts = useMutation({
    mutationFn: () => api.fix(where.mountId, where.number, { kind: "conflicts" }),
    onSuccess: (answer) => toast.success(answer.delivered === "message" ? "Asked Otterflo to fix the conflicts in its run." : "Otterflo started fixing the conflicts."),
    onError: (error) => toast.error(errorText(error)),
  });

  const can = page.viewer.can;
  const open = page.state === "open";
  const busy = doMerge.isPending || autoOn.isPending || autoOff.isPending || update.isPending || state.isPending;
  const conflictText = conflictFilesText(merge.conflicts);
  const autoText = autoMergeText(merge.autoMerge);
  const showsButton = open && SHOWS_MERGE_BUTTON.has(merge.state) && method !== null && can.merge?.allowed && !merge.autoMerge.enabled;
  const showsGithub = merge.state === "blocked" || merge.state === "draft" || merge.state === "conflicts";

  return (
    <section aria-label="Merge" data-merge-state={merge.state} className="relative flex flex-col rounded-xl border border-border bg-background">
      <div className="flex items-start gap-3.5 p-4 pb-3.5">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", TILE[view.tone])}>
          <StateIcon state={merge.state} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-h-8 items-center">
            <h3 className="text-md font-semibold tracking-[-0.01em] text-foreground">{view.title}</h3>
          </div>
          {view.message ? <p className="text-xs text-muted-foreground">{view.message}</p> : null}
          {merge.state === "conflicts" && conflictText ? (
            <p className="text-xs text-muted-foreground">
              in <span className="font-mono text-foreground">{conflictText}</span>
            </p>
          ) : null}
          {merge.state === "behind" ? <BehindDots base={page.baseBranch} count={merge.baseCommits.length || Math.min(merge.behindBy ?? 0, 5)} /> : null}
          {merge.lines.length > 0 && merge.state !== "behind" && merge.state !== "conflicts" ? (
            <div className="flex flex-col">
              {merge.lines.map((line) => (
                <div key={line.kind} className="flex h-[26px] shrink-0 items-center gap-2">
                  <StateMark state={lineTone(line)} />
                  <span className="w-[172px] shrink-0 truncate text-sm text-foreground">{line.text}</span>
                  {line.detail ? <span className="min-w-0 truncate text-xs text-muted-foreground">{line.detail}</span> : null}
                </div>
              ))}
            </div>
          ) : null}
          <WriteError error={doMerge.error} action="Merge" onThroughApp={() => doMerge.mutate({ prefer: "app" })} className="pt-1" />
          <WriteError error={autoOn.error} action="Turn on auto-merge" onThroughApp={() => autoOn.mutate({ prefer: "app" })} className="pt-1" />
          <WriteError error={autoOff.error} action="Cancel auto-merge" onThroughApp={() => autoOff.mutate({ prefer: "app" })} className="pt-1" />
          <WriteError error={update.error} action="Update" onThroughApp={() => update.mutate({ prefer: "app" })} className="pt-1" />
          <WriteError error={state.error} action={page.state === "open" ? "Close" : "Reopen"} onThroughApp={() => state.variables && state.mutate({ to: state.variables.to, prefer: "app" })} className="pt-1" />
        </div>
        <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
          {showsGithub ? (
            <a href={page.url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "ghost" })}>
              <GithubMark />
              Open in GitHub
            </a>
          ) : null}
          {merge.state === "conflicts" && open && can.fix?.allowed ? (
            <Button className="px-3 font-semibold" loading={fixConflicts.isPending} onClick={() => fixConflicts.mutate()}>
              <OtterAgentIcon size={15} data-icon="inline-start" />
              Ask Otterflo to fix
            </Button>
          ) : null}
          {merge.state === "behind" && open && can.update_branch?.allowed ? (
            <Button className="px-3 font-semibold" loading={update.isPending} disabled={busy} onClick={() => update.mutate({})}>
              <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.9} data-icon="inline-start" className="size-3.5" />
              Update branch
            </Button>
          ) : null}
          {merge.state === "checks_failed" && merge.failedCheck && open ? <FixWithOtterflo check={merge.failedCheck} variant="button" /> : null}
          {merge.state === "closed" && can.close?.allowed ? (
            <Button variant="outline" loading={state.isPending} onClick={() => state.mutate({ to: "open" })}>
              Reopen
            </Button>
          ) : null}
          {open && can.close?.allowed && (merge.state === "ready" || merge.state === "checks_pending" || merge.state === "checks_failed" || merge.state === "review_required") ? (
            <Button variant="ghost" disabled={busy} loading={state.isPending} onClick={() => state.mutate({ to: "closed" })}>
              Close pull request
            </Button>
          ) : null}
          {showsButton ? (
            <MergeSplitButton
              methods={merge.methods}
              method={method!}
              onMethod={setMethod}
              commits={page.counts.commits}
              baseBranch={page.baseBranch}
              repo={page.repo}
              disabled={!canMergeNow(page) || busy}
              title={merge.state === "checks_pending" ? "Waiting for checks" : undefined}
              loading={doMerge.isPending}
              onMerge={() => doMerge.mutate({})}
            />
          ) : null}
        </div>
      </div>
      {autoText ? (
        <div className="flex h-11 shrink-0 items-center gap-2.5 rounded-b-xl border-t border-border bg-sidebar pr-4 pl-[62px]">
          <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.7} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-xs text-foreground">{autoText}</span>
          {can.auto_merge?.allowed ? (
            <Button variant="ghost" loading={autoOff.isPending} onClick={() => autoOff.mutate({})}>
              Cancel auto-merge
            </Button>
          ) : null}
        </div>
      ) : merge.autoMerge.shown && open && method ? (
        <label className="flex h-11 shrink-0 cursor-pointer items-center gap-2.5 rounded-b-xl border-t border-border bg-sidebar pr-4 pl-[62px]">
          <Switch checked={false} disabled={busy || !can.auto_merge?.allowed} onCheckedChange={(on) => (on ? autoOn.mutate({}) : undefined)} />
          <span className="text-xs text-foreground">Merge when checks pass</span>
          <span className="text-xs text-muted-foreground">· {methodLabel(method)}</span>
        </label>
      ) : null}
    </section>
  );
}

/** "main ── ● ─ ● ─ ● ─ ●  Checks run again after the update": the base and its new commits. */
function BehindDots({ base, count }: { base: string; count: number }) {
  return (
    <div className="flex h-[26px] shrink-0 items-center gap-1.5" aria-label={`${base} has ${count} new commits`}>
      <span className="font-mono text-[12px] leading-4 text-muted-foreground">{base}</span>
      {Array.from({ length: Math.max(1, count) }, (_, index) => (
        <span key={index} aria-hidden className="flex items-center gap-1.5">
          <span className={cn("h-[1.5px] shrink-0 bg-border-focus/60", index === 0 ? "w-6" : "w-3.5")} />
          <span className="size-2 shrink-0 rounded-full bg-warning" />
        </span>
      ))}
      <span className="ml-1.5 text-xs text-muted-foreground">Checks run again after the update</span>
    </div>
  );
}

/**
 * The split button: the main action merges with the chosen method; the arrow opens the menu of
 * the methods the repo allows, with "Only methods acme/api allows". One method: a plain button.
 */
export function MergeSplitButton({
  methods,
  method,
  onMethod,
  commits,
  baseBranch,
  repo,
  disabled,
  title,
  loading,
  onMerge,
  defaultOpen,
}: {
  methods: readonly MergeMethod[];
  method: MergeMethod;
  onMethod: (method: MergeMethod) => void;
  commits: number;
  baseBranch: string;
  repo: string;
  disabled?: boolean;
  title?: string;
  loading?: boolean;
  onMerge: () => void;
  defaultOpen?: boolean;
}) {
  const main = (
    <Button className={cn("px-3 font-semibold", methods.length > 1 && "rounded-r-none pr-[11px]")} disabled={disabled} title={title} loading={loading} onClick={onMerge}>
      <HugeiconsIcon icon={GitMergeIcon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
      {methodButton(method)}
    </Button>
  );
  if (methods.length <= 1) return main;
  return (
    <div className="flex">
      {main}
      <DropdownMenu defaultOpen={defaultOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label="Merge methods"
              className="w-7 rounded-l-none border-l border-l-white/30 bg-primary-hover px-0"
              disabled={loading}
            />
          }
        >
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2.2} className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[280px] rounded-xl p-1.5">
          {methodChoices(methods, method, commits, baseBranch).map((one) => (
            <DropdownMenuItem
              key={one.method}
              onClick={() => onMethod(one.method)}
              className={cn("h-auto items-start gap-2.5 rounded-md px-2 py-[7px]", one.selected && "bg-tint data-highlighted:bg-tint-hover")}
            >
              {one.selected ? (
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="mt-0.5 size-4 text-selected-foreground" />
              ) : (
                <span aria-hidden className="size-4 shrink-0" />
              )}
              <span className="flex min-w-0 flex-col gap-px">
                <span className={cn("text-sm font-medium", one.selected ? "text-selected-foreground" : "text-foreground")}>{one.label}</span>
                <span className="text-[12px] leading-4 text-muted-foreground">{one.hint}</span>
              </span>
            </DropdownMenuItem>
          ))}
          <div className="mt-1 flex items-center gap-2 border-t border-border px-2 pt-[9px] pb-[5px]">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.7} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-[12px] leading-4 text-muted-foreground">Only methods {repo} allows</span>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
