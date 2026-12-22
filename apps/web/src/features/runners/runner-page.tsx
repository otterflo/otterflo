import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { RunStatusIcon } from "@otterflo/ui/components/run-row";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  AlertCircleIcon,
  ArrowRight01Icon,
  BubbleChatIcon,
  CheckmarkCircle02Icon,
  HugeiconsIcon,
  PencilEdit02Icon,
  Shield01Icon,
  Task01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { RunStatus } from "@otterflo/ui/lib/tasks";
import { env } from "@/env";
import { AgentLogo, agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useRunnersAt } from "./routes";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import type { Run } from "@/features/chats/run-types";
import { useNow } from "@/features/chats/use-now";
import { dayLabel } from "@/features/settings/format";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError } from "@/features/settings/settings-page";
import { sourcesQuery, type Source } from "@/features/sources/api";
import { statusLabel } from "@/features/sources/connect";
import { DatabaseTile, StatusDot } from "@/features/sources/source-bits";
import { useRenameRunner, useRunners, workspaceRunsQuery } from "./api";
import { RemoveRunnerDialog } from "./remove-runner-dialog";
import { ProviderChip, ServeChip, useServedAgents } from "./runner-bits";
import { PresenceDot, RunnerMark } from "./runner-mark";
import { SetupBlock } from "./setup-block";
import { agoText, presenceOf, runnerNameProblem, runsSummary, statusWord, tokenPreview } from "./status";
import type { Runner } from "./types";


/** A run went to this runner. */
const onRunner = (run: Run, runnerId: string) => run.sandbox?.kind === "runner" && run.sandbox.runnerId === runnerId;
const isActive = (status: string) => status === "queued" || status === "running" || status === "waiting_approval";

/** The sources this runner serves: those set to it, and any its heartbeat lists that the person can see. */
export function runnerSources(runner: Runner, sources: readonly Source[]): Source[] {
  const listed = new Set(runner.serves.sources.map((source) => source.id));
  return sources.filter((source) => source.runner?.id === runner.id || listed.has(source.id));
}

/**
 * A runner's page (W101): its state, what its last heartbeat said it serves, its runs, and Remove.
 * One that never connected shows how to start it instead of what it serves.
 */
export function RunnerPage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { runner: string };
  const runnerId = idFromSlug(params.runner) ?? "";
  const { runners, query } = useRunners(workspace.id, workspace.role, { poll: 10_000 });
  const runner = runners.find((item) => item.id === runnerId) ?? null;
  const runnersAt = useRunnersAt();
  useCanonicalAddress(runner ? runnersAt.runner(runner) : null, runner ? params.runner === namedParam(runner) : true);

  if (!canManageWorkspace(workspace.role)) {
    return (
      <Column>
        <p className="flex items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          Only owners and admins see runners.
        </p>
      </Column>
    );
  }
  if (query.isPending) {
    return (
      <Column>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-48 w-full" />
      </Column>
    );
  }
  if (query.isError) {
    return (
      <Column>
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      </Column>
    );
  }
  if (!runner) {
    return (
      <Column>
        <Breadcrumb />
        <p className="rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">
          This runner isn’t in {workspace.name} any more. It may have been removed.
        </p>
      </Column>
    );
  }
  return <RunnerDetails runner={runner} workspaceId={workspace.id} />;
}

function Column({ children }: { children: ReactNode }) {
  return (
    <ShortcutScope page className="flex flex-1 flex-col items-center px-6 pt-8 pb-16">
      <div className="flex w-full max-w-[896px] min-w-0 flex-col gap-5">{children}</div>
    </ShortcutScope>
  );
}

function Breadcrumb() {
  const runnersAt = useRunnersAt();
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
      <Link {...runnersAt.list()} className="rounded-sm outline-none hover:text-foreground focus-visible:text-foreground">
        Runners
      </Link>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3" />
    </nav>
  );
}

function RunnerDetails({ runner, workspaceId }: { runner: Runner; workspaceId: string }) {
  const navigate = useNavigate();
  const runnersAt = useRunnersAt();
  const now = new Date(useNow(5_000));
  const presence = presenceOf(runner);
  const runs = useQuery({ ...workspaceRunsQuery(workspaceId), refetchInterval: 15_000, retry: false });
  const sources = useQuery({ ...sourcesQuery(workspaceId), retry: false });
  const mine = useMemo(() => (runs.data ?? []).filter((run) => onRunner(run, runner.id)), [runs.data, runner.id]);
  const active = mine.filter((run) => isActive(run.status));
  const served = useMemo(() => runnerSources(runner, sources.data ?? []), [runner, sources.data]);
  const [removing, setRemoving] = useState(false);

  return (
    <Column>
      <header className="flex flex-col gap-1.5">
        <Breadcrumb />
        <NameRow runner={runner} workspaceId={workspaceId} />
      </header>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        <Stat label="Status">
          <span className={cn("flex items-center gap-1.5", presence === "online" && "text-success")}>
            <PresenceDot presence={presence} />
            {statusWord(presence)}
          </span>
        </Stat>
        <Stat label="Last seen">{runner.lastSeenAt ? agoText(runner.lastSeenAt, now) : "Never"}</Stat>
        <Stat label="Version">{runner.version ?? "None yet"}</Stat>
        <Stat label="Token">{tokenPreview(runner.tokenStart)}</Stat>
        <Stat label="Added">
          {runner.createdBy ? `${runner.createdBy.name.split(" ")[0]} · ` : ""}
          {dayLabel(runner.createdAt, now)}
        </Stat>
      </div>

      {presence === "never" ? (
        <Card title="Set it up" aside="its token was shown once, when it was added">
          <div className="flex flex-col gap-2.5 p-3.5">
            <SetupBlock apiUrl={env.apiUrl} token={null} />
            <p className="text-xs text-muted-foreground">
              Use the token you copied when you added it. Lost it? Remove this runner and add it again: a token is never shown twice.
            </p>
          </div>
        </Card>
      ) : (
        <Serves runner={runner} workspaceId={workspaceId} sources={served} />
      )}

      <Card
        title="Runs"
        aside={
          runs.data ? runsSummary(mine, now) : undefined
        }
      >
        {runs.isPending ? (
          <div className="flex flex-col gap-2 p-3.5">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
          </div>
        ) : runs.isError ? (
          <p className="px-3.5 py-3 text-sm text-muted-foreground">Couldn’t load its runs.</p>
        ) : mine.length === 0 ? (
          <p className="px-3.5 py-3 text-sm text-muted-foreground">No runs yet. Pick {runner.name} in the “where” picker of a chat, a task or a routine.</p>
        ) : (
          <ul className="flex flex-col">
            {mine.slice(0, 20).map((run) => (
              <RunLine key={run.id} run={run} workspaceId={workspaceId} now={now} />
            ))}
          </ul>
        )}
      </Card>

      <section className="flex items-center gap-4 rounded-xl border border-destructive/30 bg-destructive/4 px-3.5 py-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-sm font-semibold">Remove this runner</h2>
          <p className="text-xs text-muted-foreground">Its token stops at once, its runs end, and its databases are unreachable until you move them.</p>
        </div>
        <Button variant="destructive" onClick={() => setRemoving(true)}>
          Remove…
        </Button>
      </section>

      <RemoveRunnerDialog
        open={removing}
        onOpenChange={setRemoving}
        runner={runner}
        workspaceId={workspaceId}
        activeRuns={active}
        sources={served}
        onRemoved={() => {
          toast.success(`Removed ${runner.name}`);
          void navigate(runnersAt.list());
        }}
      />
    </Column>
  );
}

/** The runner's name as the page title, with Rename: an inline field, ↵ saves and Esc puts it back. */
function NameRow({ runner, workspaceId }: { runner: Runner; workspaceId: string }) {
  const rename = useRenameRunner(workspaceId);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const presence = presenceOf(runner);

  async function save() {
    if (draft === null) return;
    const next = draft.trim();
    if (next === runner.name) {
      setDraft(null);
      return;
    }
    const problem = runnerNameProblem(next);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      await rename.mutateAsync({ runnerId: runner.id, name: next });
      setDraft(null);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't rename it. Try again.");
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-3">
        <RunnerMark name={runner.name} presence={presence} size="lg" className="size-11 rounded-xl" />
        {draft === null ? (
          <>
            <h1 className="min-w-0 truncate text-xl font-semibold tracking-[-0.01em]">{runner.name}</h1>
            <Button variant="ghost" size="sm" onClick={() => setDraft(runner.name)}>
              <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
              Rename
            </Button>
          </>
        ) : (
          <Input
            autoFocus
            aria-label="Runner name"
            value={draft}
            maxLength={60}
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              setError(null);
            }}
            onBlur={() => void save()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void save();
              } else if (event.key === "Escape") {
                event.stopPropagation();
                setDraft(null);
                setError(null);
              }
            }}
            className="h-9 max-w-sm text-lg font-semibold"
          />
        )}
      </div>
      {error ? <p className="pl-14 text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border px-3.5 py-2.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="truncate text-sm font-semibold">{children}</span>
    </div>
  );
}

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col rounded-xl border border-border">
      <div className="flex h-10 items-center justify-between gap-3 border-b border-border px-3.5">
        <h2 className="text-sm font-semibold">{title}</h2>
        {aside ? <span className="truncate text-xs text-muted-foreground">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

function ServeRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3 border-b border-border px-3.5 py-2 last:border-b-0">
      <span className="w-32 shrink-0 text-sm text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

function Serves({ runner, workspaceId, sources }: { runner: Runner; workspaceId: string; sources: readonly Source[] }) {
  const agents = useServedAgents(workspaceId, runner.serves.agents);
  return (
    <Card title="What it serves" aside="from its last heartbeat">
      <ServeRow label="Agents">
        {agents.length ? (
          agents.map((agent) => (
            <ServeChip key={agent.id} icon={<AgentLogo agent={agent} size={16} />} className="h-7 px-2 text-sm">
              {agentDisplayName(agent, { list: true })}
            </ServeChip>
          ))
        ) : (
          <span className="text-sm text-muted-foreground">No agent images on this machine yet</span>
        )}
      </ServeRow>
      <ServeRow label="Model keys">
        {runner.serves.models.map((provider) => (
          <ProviderChip key={provider} provider={provider} />
        ))}
        <span className="text-xs text-muted-foreground">
          {runner.serves.models.length ? "set on the machine, never sent to Otterflo" : "None yet: add keys on the machine"}
        </span>
      </ServeRow>
      <ServeRow label="Sandboxes">
        {runner.serves.sandbox ? (
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-4 text-success" />
            Docker is running
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-sm font-medium text-destructive">
            <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden className="size-4" />
            Docker isn’t answering, so runs can’t start there
          </span>
        )}
      </ServeRow>
      <ServeRow label="Databases">
        {sources.length === 0 ? (
          <span className="text-sm text-muted-foreground">None. Connect Postgres from this runner in Plugins.</span>
        ) : (
          <ul className="flex w-full flex-col gap-1.5">
            {sources.map((source) => (
              <li key={source.id} className="flex min-w-0 items-center gap-2">
                <DatabaseTile size={20} />
                <span className="truncate text-sm font-medium">{source.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {source.folder.name} / {source.name}
                </span>
                <span className="ml-auto flex shrink-0 items-center gap-3">
                  {source.runner && source.runner.id !== runner.id ? (
                    <span className="text-xs text-muted-foreground">moved to {source.runner.name}</span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <StatusDot status={source.status} />
                      {source.status === "ready" || source.status === "warning" ? "Reachable" : statusLabel(source.status)}
                    </span>
                  )}
                  <Link {...at.database(source)} className="text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
                    Move
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        )}
      </ServeRow>
    </Card>
  );
}

/** One run on the runner: its state, agent, where it lives (a task or a chat), who and when. */
function RunLine({ run, workspaceId, now }: { run: Run; workspaceId: string; now: Date }) {
  const agents = useServedAgents(workspaceId, [run.agent.id]);
  const agent = agents[0];
  const status = run.status as RunStatus;
  const target = run.taskId ? at.task({ id: run.taskId }) : run.chatId ? at.chat({ id: run.chatId }) : null;
  const statusText: Record<string, string> = {
    queued: "Waiting",
    running: "Running",
    waiting_approval: "Asking",
    finished: "Done",
    failed: "Failed",
    stopped: "Stopped",
  };
  // Beside the halftone sea: blue while it works, amber while it asks the person.
  const tone =
    status === "failed"
      ? "text-destructive"
      : status === "finished"
        ? "text-success"
        : status === "waiting_approval"
          ? "text-warning"
          : status === "running"
            ? "text-tint-foreground"
            : "text-muted-foreground";
  const body = (
    <>
      <span className="flex w-4 shrink-0 justify-center">
        <RunStatusIcon status={status} />
      </span>
      <AgentLogo agent={agent ?? { id: run.agent.id }} size={16} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">
          {agentDisplayName(run.agent)} for {run.startedBy.name.split(" ")[0]}
        </span>
        {status === "failed" && run.error ? <span className="truncate text-xs text-muted-foreground">{run.error}</span> : null}
      </span>
      <span className="flex h-[22px] shrink-0 items-center gap-1 rounded-sm border border-border px-1.5 text-xs">
        <HugeiconsIcon icon={run.taskId ? Task01Icon : BubbleChatIcon} strokeWidth={1.75} aria-hidden className="size-3 text-muted-foreground" />
        {run.taskId ?? "Chat"}
      </span>
      <span className="w-40 shrink-0 truncate text-right text-xs text-muted-foreground">
        {run.routineId ? "Routine" : run.startedBy.name.split(" ")[0]} · {agoText(run.startedAt ?? run.createdAt, now)}
      </span>
      <span className={cn("w-16 shrink-0 text-right text-xs font-medium", tone)}>{statusText[status] ?? status}</span>
    </>
  );
  const className = "flex min-h-11 items-center gap-2.5 border-b border-border px-3.5 py-2 last:border-b-0";
  return (
    <li>
      {target ? (
        <Link {...target} className={cn(className, "outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent")}>
          {body}
        </Link>
      ) : (
        <div className={className}>{body}</div>
      )}
    </li>
  );
}

