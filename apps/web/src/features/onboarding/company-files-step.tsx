import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Spinner } from "@otterflo/ui/components/spinner";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import {
  ArrowDown01Icon,
  File02Icon,
  Folder01Icon,
  HugeiconsIcon,
  Image01Icon,
  AgentSparkleIcon,
  PlugSocketIcon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { meQuery, pendingApprovalsQuery, queryKeys } from "@/lib/api/queries";
import { at, pathIn } from "@/lib/links";
import { Markdown } from "@/lib/markdown";
import { teamIconFor } from "@/lib/teams/team-icons";
import { IncludedSpentNote, includedSpentMessage } from "@/features/spend/included";
import { onboardingApi, onboardingStorage, storeState, useStateMutation } from "./api";
import { HeadingChip, StepFooter, StepHeading } from "./frame";
import { companyFiles } from "./preview";
import type { OnboardingState } from "./types";

const WRITING = new Set(["queued", "running", "waiting_approval"]);

/**
 * W56, "Company knowledge": General / Company with company.md open. While the built-in agent
 * writes the files they show in the agent blue, and its approval cards stand in the file's place. Without a
 * model, company.md keeps the basics and voice.md waits; "Write them" starts the run once one is
 * added (Settings · Models).
 */
export function CompanyFilesStep({ state }: { state: OnboardingState }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(`${state.company.folder}/company.md`);
  const writing = WRITING.has(state.knowledge.status);
  const files = companyFiles(state);
  const storage = onboardingStorage(state.workspaceId);

  const exists = state.company.files.includes(open);
  const content = useQuery({
    queryKey: ["onboarding", "file", state.workspaceId, open, state.knowledge.status, state.company.files.length],
    queryFn: async () => {
      const node = await storage.resolve(open);
      return (await storage.getText(node.id)).text;
    },
    enabled: exists && open.endsWith(".md"),
    retry: 1,
  });

  const approvals = useQuery({ ...pendingApprovalsQuery(state.workspaceId), enabled: state.knowledge.status === "waiting_approval", refetchInterval: 2_000 });
  const asks = (approvals.data ?? []).filter((approval) => approval.runId === state.knowledge.runId && approval.status === "pending");

  const done = useStateMutation(() => onboardingApi.setStep(state.workspaceId, "company", "done"));
  const write = useStateMutation(() => onboardingApi.startKnowledge(state.workspaceId));
  const [answering, setAnswering] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function answer(approvalId: string, decision: "allow_once" | "deny") {
    setAnswering(approvalId);
    try {
      await onboardingApi.answerApproval(approvalId, decision);
      void queryClient.invalidateQueries({ queryKey: queryKeys.pendingApprovals(state.workspaceId) });
      storeState(queryClient, await onboardingApi.getState(state.workspaceId));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn't send your answer. Try again.");
    } finally {
      setAnswering(null);
    }
  }

  const voice = files.find((file) => file.name === "voice.md") ?? { name: "voice.md", state: "pending" as const };
  const name = open.slice(open.lastIndexOf("/") + 1);
  const brandFiles = state.company.files.filter((path) => path.includes("/Company/brand/"));

  return (
    <>
      <StepHeading
        title="Company knowledge"
        subtitle="Files every agent reads before it answers. Open one to edit it later."
        chip={
          writing ? (
            <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-agent-tint px-2 text-xs text-agent-foreground">
              <Spinner className="size-3" />
              {state.knowledge.status === "waiting_approval" ? "Waiting for you" : "Writing"}
            </span>
          ) : state.knowledge.status === "finished" ? (
            <HeadingChip icon={Tick02Icon} iconClassName="text-success">
              Written
            </HeadingChip>
          ) : state.knowledge.status === "needs_model" || (state.knowledge.status === "not_started" && !state.model.usable) ? (
            <HeadingChip icon={PlugSocketIcon}>{state.company.website ? "Needs a model" : "Basics only"}</HeadingChip>
          ) : null
        }
      />

      <div className="flex h-130 shrink-0 overflow-hidden rounded-xl border border-border max-sm:h-auto max-sm:flex-col">
        <nav aria-label="General / Company" className="flex w-59 shrink-0 flex-col gap-px border-r border-border bg-sidebar px-2 py-3 max-sm:w-full max-sm:border-r-0 max-sm:border-b">
          <TreeLine depth={0} chevron>
            <TeamSquare color="saffron" icon={teamIconFor({ isGeneral: true })} size={16} />
            General
          </TreeLine>
          <TreeLine depth={1} chevron>
            <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} aria-hidden className="size-[15px]" />
            <span className="font-medium">Company</span>
          </TreeLine>
          {files
            .filter((item) => item.name.endsWith(".md"))
            .map((info) => {
            const file = info.name;
            const path = `${state.company.folder}/${file}`;
            const selected = open === path;
            const available = state.company.files.includes(path);
            return (
              <button
                key={file}
                type="button"
                disabled={!available}
                aria-current={selected ? "true" : undefined}
                onClick={() => setOpen(path)}
                className={cn(
                  "flex h-6.5 shrink-0 items-center gap-2 rounded-md pr-1.5 pl-13.5 text-left text-sm outline-none disabled:cursor-default",
                  selected ? "bg-tint text-tint-foreground focus-visible:bg-tint-hover" : "hover:bg-accent focus-visible:bg-accent",
                  info.state === "writing" && !selected && "text-agent-foreground",
                  !available && info.state !== "writing" && "text-muted-foreground",
                )}
              >
                <HugeiconsIcon icon={File02Icon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 shrink-0", selected ? "" : "text-muted-foreground")} />
                <span className="min-w-0 flex-1 truncate">{file}</span>
                {info.state === "writing" ? (
                  <Spinner className="size-3" />
                ) : info.state === "needs_model" ? (
                  <HugeiconsIcon icon={PlugSocketIcon} strokeWidth={2} aria-label="Needs a model" className="size-3 shrink-0 text-muted-foreground" />
                ) : null}
              </button>
            );
          })}
          {brandFiles.length > 0 ? (
            <>
              <TreeLine depth={2} chevron>
                <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} aria-hidden className="size-[15px]" />
                brand
              </TreeLine>
              {brandFiles.map((path) => (
                <TreeLine key={path} depth={3}>
                  <HugeiconsIcon icon={path.endsWith(".md") ? File02Icon : Image01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
                  <span className="truncate">{path.slice(path.lastIndexOf("/") + 1)}</span>
                </TreeLine>
              ))}
            </>
          ) : null}
          <span className="flex-1" />
          <div className="flex flex-col gap-2 border-t border-border px-2 pt-2.5 pb-1">
            <span className="text-xs text-muted-foreground">Read by every agent</span>
            <span className="flex items-center gap-1.5">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-[7px] bg-agent text-primary-foreground">
                <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={2} aria-hidden className="size-4" />
              </span>
              <span className="text-xs text-muted-foreground">and every agent you add</span>
            </span>
          </div>
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-2 pl-4">
            <span className="text-sm font-semibold">{name}</span>
            {state.knowledge.status === "finished" ? (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-agent text-primary-foreground">
                  <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={2} aria-hidden className="size-3" />
                </span>
                Otterflo agent
              </span>
            ) : null}
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-5 py-4">
            {asks.map((ask) => (
              <ShortcutScope key={ask.id} className="flex flex-col gap-2.5 rounded-lg border border-agent/40 bg-agent-tint px-3 py-2.5">
                <span className="flex items-center gap-2 text-sm font-medium text-agent-foreground">
                  <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} aria-hidden className="size-4 text-agent" />
                  {ask.title}
                </span>
                <span className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" shortcut="mod+backspace" disabled={answering !== null} onClick={() => void answer(ask.id, "deny")}>
                    Deny
                  </Button>
                  <Button size="sm" shortcut="mod+enter" loading={answering === ask.id} disabled={answering !== null} onClick={() => void answer(ask.id, "allow_once")}>
                    Allow once
                  </Button>
                </span>
              </ShortcutScope>
            ))}
            {state.knowledge.status === "needs_model" || (state.knowledge.status === "not_started" && !state.model.usable) ? (
              <NeedsModel state={state} onWrite={() => write.mutate(undefined)} writing={write.isPending} />
            ) : null}
            {content.data ? (
              <Markdown text={content.data} className="text-sm leading-5" />
            ) : content.isError ? (
              <p className="text-xs text-muted-foreground">Can't open {name} here. It is in General / Company.</p>
            ) : exists ? (
              <div aria-busy="true" className="flex flex-col gap-2">
                <span className="h-5 w-48 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                <span className="h-3.5 w-72 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              </div>
            ) : null}
            {voice.state === "writing" ? (
              <div className="flex items-center gap-2 rounded-lg bg-agent-tint px-2.5 py-2 text-xs text-agent-foreground">
                <Spinner className="size-3" />
                <span className="font-medium">Writing voice.md</span>
                <span>from your site</span>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {done.error || write.error ? <Failure error={done.error ?? write.error} /> : null}

      <StepFooter
        icon={Folder01Icon}
        note={
          <>
            Edit any time in <span className="font-medium text-link">General / Company</span>
          </>
        }
      >
        <Button size="lg" shortcut="mod+enter" loading={done.isPending} onClick={() => done.mutate(undefined)}>
          Looks right
        </Button>
      </StepFooter>
    </>
  );
}

/** W63's card, on W56: the files wait for a model; once one is added, "Write them". */
function NeedsModel({ state, onWrite, writing }: { state: OnboardingState; onWrite: () => void; writing: boolean }) {
  const canWrite = state.model.usable && Boolean(state.company.website);
  // Settings · Models of the workspace onboarding is making, in a new tab.
  const me = useQuery(meQuery());
  const slug = me.data?.workspaces.find((workspace) => workspace.id === state.workspaceId)?.slug;
  const modelsHref = slug ? pathIn(slug, at.settings("models")) : "/settings/models";
  return (
    <div className="flex items-center gap-3 rounded-xl border border-dashed border-border-focus px-3.5 py-3">
      <div aria-hidden className="flex gap-1.5">
        {["company", "voice"].map((label) => (
          <span key={label} className="flex flex-col items-center gap-1">
            <span className="flex h-9 w-7.5 items-center justify-center rounded-[4px] border border-dashed border-border-focus">
              <HugeiconsIcon icon={PlugSocketIcon} strokeWidth={2} className="size-3 text-muted-foreground" />
            </span>
            <span className="text-2xs text-muted-foreground">{label}</span>
          </span>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">{state.company.website ? "company.md and voice.md wait for a model" : "company.md holds the basics"}</span>
        <span className="text-xs text-muted-foreground">
          {state.company.website ? "Add one in Settings · Models and Otterflo writes them from your site." : "Write more in it any time."}
        </span>
      </div>
      {canWrite ? (
        <Button variant="outline" loading={writing} onClick={onWrite}>
          Write them
        </Button>
      ) : state.company.website ? (
        <a href={modelsHref} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
          Add a model
        </a>
      ) : null}
    </div>
  );
}

function TreeLine({ depth, chevron = false, children }: { depth: number; chevron?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex h-6.5 shrink-0 items-center gap-2 pr-1.5 text-sm" style={{ paddingLeft: 6 + depth * 14 + (chevron ? 0 : 20) }}>
      {chevron ? <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" /> : null}
      {children}
    </div>
  );
}

/** A failed call's sentence; included AI used up adds the way to the model providers. */
function Failure({ error }: { error: unknown }) {
  const spent = includedSpentMessage(error);
  if (spent) return <IncludedSpentNote message={spent} />;
  return <p className="text-xs text-destructive">{error instanceof Error ? error.message : "Something went wrong. Try again."}</p>;
}
