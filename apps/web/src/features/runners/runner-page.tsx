import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useId, useMemo, useState, type ReactNode } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { FactList } from "@otterflo/ui/components/fact-list";
import { ListRow } from "@otterflo/ui/components/list-row";
import { ThingHead } from "@otterflo/ui/components/page-body";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { Alert02Icon, Delete02Icon, HugeiconsIcon, PencilEdit02Icon } from "@otterflo/ui/lib/icons";
import { env } from "@/env";
import type { Run } from "@/features/chats/run-types";
import { firstName } from "@/features/chats/format";
import { useNow } from "@/features/chats/use-now";
import { MissingPage } from "@/features/empty/missing-page";
import { healthLine } from "@/features/run-locations/words";
import { dayLabel } from "@/features/settings/format";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError } from "@/features/settings/settings-page";
import { sourcesQuery, type Source } from "@/features/sources/api";
import { statusLabel } from "@/features/sources/connect";
import { DatabaseTile } from "@/features/sources/source-bits";
import { LoadingRows } from "@/features/tools/loading-rows";
import { RenameDialog } from "@/features/tools/rename-dialog";
import { Strip } from "@/features/tools/strip";
import { AgentLogo, agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, namedParam } from "@/lib/links";
import { useCanonicalAddress } from "@/lib/use-canonical-address";
import { useRenameRunner, useRunners, workspaceRunsQuery } from "./api";
import { RemoveRunnerDialog } from "./remove-runner-dialog";
import { AgentNames, useServedAgents } from "./runner-bits";
import { RunnerMark } from "./runner-mark";
import { ManagersOnly, RunnerScreen } from "./runner-screen";
import { useRunnersAt } from "./routes";
import { SetupBlock } from "./setup-block";
import { agoText, presenceOf, providerChip, runnerNameProblem, runsSummary, statusWord, tokenPreview, versionText } from "./status";
import type { Runner } from "./types";

/** How many of its newest runs show. */
const RUNS_SHOWN = 20;

/** A run went to this runner. */
const onRunner = (run: Run, runnerId: string) => run.sandbox?.kind === "runner" && run.sandbox.runnerId === runnerId;
const isActive = (status: string) => status === "queued" || status === "running" || status === "waiting_approval";

/** The sources this runner serves: those set to it, and any its heartbeat lists that the person can see. */
export function runnerSources(runner: Runner, sources: readonly Source[]): Source[] {
  const listed = new Set(runner.serves.sources.map((source) => source.id));
  return sources.filter((source) => source.runner?.id === runner.id || listed.has(source.id));
}

const place = (label: string) => ({ icon: <ColorIcon name="computer" size={16} />, label });

/**
 * A runner's page: how it is, what its last heartbeat said it serves, and its runs. One that never connected
 * shows how to start it instead of what it serves.
 */
export function RunnerPage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { runner: string };
  const runnerId = idFromSlug(params.runner) ?? "";
  const { runners, query } = useRunners(workspace.id, workspace.role, { poll: 10_000 });
  const runner = runners.find((item) => item.id === runnerId) ?? null;
  const runnersAt = useRunnersAt();
  useCanonicalAddress(runner ? runnersAt.runner(runner) : null, runner ? params.runner === namedParam(runner) : true);
  const here = place("Runner");

  if (!canManageWorkspace(workspace.role)) {
    return (
      <RunnerScreen here={here}>
        <ManagersOnly>Only owners and admins see runners.</ManagersOnly>
      </RunnerScreen>
    );
  }
  if (query.isPending) {
    return (
      <RunnerScreen here={here}>
        <div role="status" aria-label="Loading the runner" className="flex items-center gap-4">
          <Skeleton className="size-14 rounded-xl" />
          <span className="flex flex-col gap-2.5">
            <Skeleton className="h-6 w-56" />
            <Skeleton className="h-3 w-40" />
          </span>
        </div>
        <LoadingRows label="Loading its runs" className="pt-14" />
      </RunnerScreen>
    );
  }
  if (query.isError) {
    return (
      <RunnerScreen here={here}>
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      </RunnerScreen>
    );
  }
  if (!runner)
    return (
      <MissingPage
        action={
          <Link {...runnersAt.list()} className={buttonVariants({ size: "page" })}>
            All runners
          </Link>
        }
      />
    );
  // Another runner is another page: nothing of the last one stays open on it.
  return <RunnerDetails key={runner.id} runner={runner} workspaceId={workspace.id} />;
}

function RunnerDetails({ runner, workspaceId }: { runner: Runner; workspaceId: string }) {
  const navigate = useNavigate();
  const runnersAt = useRunnersAt();
  const now = new Date(useNow(5_000));
  const presence = presenceOf(runner);
  const runs = useQuery({ ...workspaceRunsQuery(workspaceId), refetchInterval: 15_000, retry: false });
  const sources = useQuery({ ...sourcesQuery(workspaceId), retry: false });
  const rename = useRenameRunner(workspaceId);
  const mine = useMemo(() => (runs.data ?? []).filter((run) => onRunner(run, runner.id)), [runs.data, runner.id]);
  const active = mine.filter((run) => isActive(run.status));
  const served = useMemo(() => runnerSources(runner, sources.data ?? []), [runner, sources.data]);
  const [open, setOpen] = useState<"rename" | "remove" | null>(null);

  return (
    <RunnerScreen
      here={place(runner.name)}
      menu={
        <DropdownMenu>
          <DropdownMenuTrigger render={<HeaderButton label="More" />} />
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuItem onClick={() => setOpen("rename")}>
              <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} aria-hidden />
              Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => setOpen("remove")}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} aria-hidden />
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <ThingHead
        picture={<RunnerMark presence={presence} size="lg" />}
        name={runner.name}
        tags={<Tag tone={presence === "online" ? "green" : "gray"}>{statusWord(presence)}</Tag>}
      >
        {runner.lastSeenAt ? <span>Last seen {agoText(runner.lastSeenAt, now)}</span> : null}
        {runner.version ? <span>{versionText(runner.version)}</span> : null}
        <span>
          Added {runner.createdBy ? `by ${firstName(runner.createdBy.name)}, ` : ""}
          {dayLabel(runner.createdAt, now).replace(/^(Today|Yesterday)$/, (day) => day.toLowerCase())}
        </span>
        <span>Token {tokenPreview(runner.tokenStart)}</span>
      </ThingHead>
      {runner.needsUpdate ? (
        <Strip icon={Alert02Icon} tone="red" className="mt-5">
          It gets no work until it is updated. On that machine, run <code className="font-mono text-[12.5px]">sudo otterflo-runner update</code>.
        </Strip>
      ) : null}

      {presence === "never" ? (
        <Section title="Set it up" note="Its token was shown once, when it was added">
          <SetupBlock apiUrl={env.apiUrl} token={null} />
          <p className="pt-2.5 text-xs text-muted-foreground">
            Use the token you copied when you added it. Lost it? Remove this runner and add it again: a token is never shown twice.
          </p>
        </Section>
      ) : (
        <Serves runner={runner} workspaceId={workspaceId} sources={served} loading={sources.isPending} />
      )}

      <Section title="Runs" note={runs.data && mine.length ? runsSummary(mine, now) : undefined}>
        {runs.isPending ? (
          <LoadingRows label="Loading its runs" count={3} />
        ) : runs.isError ? (
          <LoadError error={runs.error} onRetry={() => void runs.refetch()} />
        ) : mine.length === 0 ? (
          <p className="text-sm text-muted-foreground">No runs yet. Pick {runner.name} for where a chat, a task or a routine runs.</p>
        ) : (
          <div role="list" aria-label="Runs">
            {mine.slice(0, RUNS_SHOWN).map((run) => (
              <RunRow key={run.id} run={run} workspaceId={workspaceId} now={now} />
            ))}
          </div>
        )}
      </Section>

      <RenameDialog
        open={open === "rename"}
        onClose={() => setOpen(null)}
        title="Rename this runner"
        name={runner.name}
        maxLength={60}
        problem={(name) => runnerNameProblem(name)}
        onRename={(name) => rename.mutateAsync({ runnerId: runner.id, name })}
      />
      <RemoveRunnerDialog
        open={open === "remove"}
        onOpenChange={(next) => setOpen(next ? "remove" : null)}
        runner={runner}
        workspaceId={workspaceId}
        activeRuns={active}
        sources={served}
        onRemoved={() => {
          toast.success(`Removed ${runner.name}`);
          void navigate(runnersAt.list());
        }}
      />
    </RunnerScreen>
  );
}

function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col pt-7">
      <SectionTitle id={id} note={note} className="mb-1.5">
        {title}
      </SectionTitle>
      {children}
    </section>
  );
}

function Serves({ runner, workspaceId, sources, loading }: { runner: Runner; workspaceId: string; sources: readonly Source[]; /** The databases are still read. */ loading: boolean }) {
  const agents = useServedAgents(workspaceId, runner.serves.agents);
  const health = healthLine(runner.health);
  return (
    <Section title="What it serves" note="From its last heartbeat">
      <Card className="px-5 py-4">
        <FactList
          rows={[
            { label: "Agents", value: agents.length ? <AgentNames agents={agents} /> : "No agent images on this machine yet" },
            {
              label: "Model keys",
              value: runner.serves.models.length ? `${runner.serves.models.map(providerChip).join(", ")}. They stay on the machine.` : "None yet. Add them on the machine.",
            },
            {
              label: "Sandboxes",
              value: !runner.serves.sandbox ? (
                <span className="text-destructive">Docker isn’t answering, so runs can’t start there</span>
              ) : health && !health.ok ? (
                <span className="text-destructive">{health.text}</span>
              ) : (
                "Docker is running"
              ),
            },
            {
              label: "Databases",
              value: sources.length ? (
                <ul className="flex flex-col gap-1.5">
                  {sources.map((source) => (
                    <ServedDatabase key={source.id} source={source} runner={runner} />
                  ))}
                </ul>
              ) : loading ? (
                <Skeleton className="h-3 w-40" />
              ) : (
                "None. Connect one from Plugins and pick this runner."
              ),
            },
          ]}
        />
      </Card>
    </Section>
  );
}

const LINK = "rounded-sm outline-none hover:underline focus-visible:underline";

function ServedDatabase({ source, runner }: { source: Source; runner: Runner }) {
  const moved = source.runner && source.runner.id !== runner.id ? source.runner.name : null;
  const reached = source.status === "ready" || source.status === "warning";
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2">
      <DatabaseTile size={16} />
      <Link {...at.database(source)} className={LINK}>
        {source.name}
      </Link>
      <span className={reached || moved ? "text-muted-foreground" : "text-destructive"}>{moved ? `Moved to ${moved}` : reached ? "Reachable" : statusLabel(source.status)}</span>
      <Link {...at.database(source)} search={{ tab: "access" }} aria-label={`Move ${source.name}`} className={`${LINK} text-link`}>
        Move
      </Link>
    </li>
  );
}

/** How a run stands, when it isn't simply done or at work. */
export function runTag(run: Pick<Run, "status" | "startedBy">, viewerId: string): { tone: TagTone; text: string } | null {
  switch (run.status) {
    case "queued":
      return { tone: "gray", text: "Waiting to start" };
    case "waiting_approval":
      return run.startedBy.userId === viewerId ? { tone: "amber", text: "Waiting for you" } : { tone: "gray", text: `Waiting for ${firstName(run.startedBy.name)}` };
    case "failed":
      return { tone: "red", text: "Didn’t work" };
    case "stopped":
      return { tone: "gray", text: "Stopped" };
    default:
      return null;
  }
}

/** One run on it: its agent and whose access it works with, where it is, and when. */
function RunRow({ run, workspaceId, now }: { run: Run; workspaceId: string; now: Date }) {
  const { me } = useActiveWorkspace();
  const agent = useServedAgents(workspaceId, [run.agent.id])[0];
  const target = run.taskId ? at.task({ id: run.taskId }) : run.chatId ? at.chat({ id: run.chatId }) : null;
  const tag = runTag(run, me.user.id);
  return (
    <div role="listitem">
      <ListRow
        picture={<AgentLogo agent={agent ?? { id: run.agent.id }} size={22} />}
        working={run.status === "running" ? `${agentDisplayName(run.agent)} is working` : false}
        title={`${agentDisplayName(run.agent)} for ${firstName(run.startedBy.name)}`}
        icon={<ColorIcon name={run.routineId ? "routines" : run.taskId ? "tasks" : "chats"} size={14} />}
        note={[run.taskId ?? "Chat", run.routineId ? "Routine" : null, run.status === "running" ? "Working" : run.status === "failed" ? run.error : null]}
        tags={tag ? <Tag tone={tag.tone}>{tag.text}</Tag> : null}
        time={agoText(run.startedAt ?? run.createdAt, now)}
        render={target ? <Link {...target} /> : undefined}
      />
    </div>
  );
}
