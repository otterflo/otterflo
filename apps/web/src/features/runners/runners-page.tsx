import { Link, useNavigate } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import {
  Add01Icon,
  ArrowRight01Icon,
  ArrowUpRight01Icon,
  Clock01Icon,
  ComputerTerminal01Icon,
  CubeIcon,
  DatabaseIcon,
  HugeiconsIcon,
  Key01Icon,
  Shield01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { guideUrl } from "@/lib/guide";
import { useRunnersAt } from "./routes";
import { useNow } from "@/features/chats/use-now";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError, SettingsPage, SkeletonRows } from "@/features/settings/settings-page";
import { useRunners } from "./api";
import { ServesSummary } from "./runner-bits";
import { RunnerMark } from "./runner-mark";
import { activeRunsText, countText, presenceOf, statusLine, tokenPreview, versionText } from "./status";
import { MAX_RUNNERS, type Runner } from "./types";
import { UpdateBadge } from "@/features/run-locations/run-order-page";
import { healthLine } from "@/features/run-locations/words";

/** A server's health from its last heartbeat (contracts/run-locations.md, "Health"), or how to update it. */
function RunnerHealthText({ runner }: { runner: Runner }) {
  const health = healthLine(runner.health);
  if (runner.needsUpdate) return <span className="truncate text-xs text-warning">Needs an update: run sudo otterflo-runner update there</span>;
  return health ? <span className={cn("truncate text-xs", health.ok ? "text-muted-foreground" : "text-warning")}>{health.text}</span> : null;
}

/** How runners work, for the empty state's second button: the user guide's page (docs/guide/runner.md). */
export const RUNNERS_DOCS_URL = guideUrl("runner");

const FACTS: ReadonlyArray<{ icon: IconSvgElement; text: string }> = [
  { icon: ArrowUpRight01Icon, text: "Connects out, nothing comes in" },
  { icon: CubeIcon, text: "Runs in sandboxes on that machine" },
  { icon: Key01Icon, text: "Uses its own model keys" },
  { icon: DatabaseIcon, text: "Database passwords stay there" },
];

/**
 * Settings › Runners (W99): the workspace's own Macs and servers, what each serves and its runs
 * now. Owners and admins only, as the API is; members don't see runners at all.
 */
export function RunnersPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const allowed = canManageWorkspace(workspace.role);
  // Every 10 seconds: a runner coming online or going quiet shows without a reload.
  const { runners, query } = useRunners(workspace.id, workspace.role, { poll: 10_000 });
  const now = new Date(useNow(15_000));
  const full = runners.length >= MAX_RUNNERS;
  const runnersAt = useRunnersAt();
  const add = () => void navigate(runnersAt.add());

  const action =
    allowed && runners.length > 0 ? (
      <Button shortcut="mod+enter" disabled={full} title={full ? `A workspace has at most ${MAX_RUNNERS} runners.` : undefined} onClick={add}>
        <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
        Add runner
      </Button>
    ) : undefined;

  return (
    <SettingsPage
      title="Runners"
      description={`Your own computers and servers that run ${workspace.name}’s agents and serve its databases.`}
      action={action}
    >
      {!allowed ? (
        <p className="flex items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          Only owners and admins see runners.
        </p>
      ) : query.isPending ? (
        <SkeletonRows rows={3} height="h-[84px]" />
      ) : query.isError ? (
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      ) : runners.length === 0 ? (
        <EmptyRunners onAdd={add} />
      ) : (
        <div className="-mt-3 flex flex-col gap-5">
          <Facts />
          <RunnersTable runners={runners} workspaceId={workspace.id} now={now} />
          <div className="flex items-center justify-between px-0.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              Only owners and admins see this page
            </span>
            <span className="tabular-nums">{countText(runners.length, MAX_RUNNERS)}</span>
          </div>
        </div>
      )}
    </SettingsPage>
  );
}

function Facts() {
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-border bg-muted/50 px-3.5 py-2 text-xs text-muted-foreground">
      {FACTS.map((fact) => (
        <li key={fact.text} className="flex items-center gap-1.5">
          <HugeiconsIcon icon={fact.icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          {fact.text}
        </li>
      ))}
    </ul>
  );
}

function RunnersTable({ runners, workspaceId, now }: { runners: readonly Runner[]; workspaceId: string; now: Date }) {
  return (
    <div role="table" aria-label="Runners" className="flex flex-col rounded-xl border border-border">
      <div role="row" className="grid h-8 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_128px_20px] items-center gap-4 border-b border-border px-4 text-xs text-muted-foreground">
        <span role="columnheader">Runner</span>
        <span role="columnheader">Serves</span>
        <span role="columnheader">Active runs</span>
        <span role="columnheader" className="sr-only">
          Open
        </span>
      </div>
      {runners.map((runner) => (
        <RunnerRow key={runner.id} runner={runner} workspaceId={workspaceId} now={now} />
      ))}
    </div>
  );
}

function RunnerRow({ runner, workspaceId, now }: { runner: Runner; workspaceId: string; now: Date }) {
  const presence = presenceOf(runner);
  const active = activeRunsText(runner);
  const runnersAt = useRunnersAt();
  return (
    <Link
      {...runnersAt.runner(runner)}
      role="row"
      className="grid min-h-[84px] grid-cols-[minmax(0,1fr)_minmax(0,1fr)_128px_20px] items-center gap-4 border-b border-border px-4 py-3 outline-none transition-colors last:rounded-b-xl last:border-b-0 hover:bg-accent/50 focus-visible:bg-accent"
    >
      <span role="cell" className="flex min-w-0 items-center gap-3">
        <RunnerMark name={runner.name} presence={presence} size="lg" />
        <span className="flex min-w-0 flex-col gap-px">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground">{runner.name}</span>
            {runner.members ? <span className="flex h-[18px] shrink-0 items-center rounded-sm bg-muted px-1.5 text-2xs font-medium text-muted-foreground">Open to members</span> : null}
            {runner.needsUpdate ? <UpdateBadge /> : null}
          </span>
          <span className={cn("truncate text-xs", presence === "online" ? "text-success" : "text-muted-foreground")}>{statusLine(runner, now)}</span>
          <RunnerHealthText runner={runner} />
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">{tokenPreview(runner.tokenStart)}</span>
            <span aria-hidden>·</span>
            <span className="shrink-0">{versionText(runner.version)}</span>
          </span>
        </span>
      </span>
      <span role="cell" className="min-w-0">
        {presence === "never" ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className="size-3 shrink-0 rounded-full border border-dashed border-border-focus" />
            Shows what it can run once it connects
          </span>
        ) : (
          <ServesSummary workspaceId={workspaceId} serves={runner.serves} />
        )}
      </span>
      <span role="cell" className="text-sm">
        {presence === "never" ? (
          <span className="font-medium text-link">Set it up</span>
        ) : active && presence === "online" ? (
          <span className="flex items-center gap-1.5 text-tint-foreground">
            <HalftoneSea state="working" size="row" />
            {active}
          </span>
        ) : active ? (
          <span className="flex items-center gap-1.5 text-foreground">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
            {active}
          </span>
        ) : (
          <span className="text-muted-foreground">None</span>
        )}
      </span>
      <span role="cell" className="flex justify-end">
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
      </span>
    </Link>
  );
}

/** W99's empty state: the machine dials out to Otterflo, and nothing comes in. */
function EmptyRunners({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="-mt-3 flex flex-col items-center gap-5 rounded-xl border border-dashed border-border-focus/60 px-6 pt-12 pb-10 text-center">
      <DialOutDiagram />
      <div className="flex max-w-md flex-col gap-1.5">
        <h2 className="text-base font-semibold">No runners yet</h2>
        <p className="text-sm text-muted-foreground">
          Run agents on your own computer or server, with its own model keys, and keep database passwords on that machine.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Button shortcut="mod+enter" onClick={onAdd}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          Add runner
        </Button>
        <a href={RUNNERS_DOCS_URL} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
          How runners work
          <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.75} data-icon="inline-end" className="size-3" />
        </a>
      </div>
    </div>
  );
}

function DialOutDiagram() {
  return (
    <div aria-hidden className="flex items-start gap-4">
      <div className="flex w-32 flex-col items-center gap-2">
        <span className="flex size-16 items-center justify-center rounded-2xl border border-border bg-muted">
          <HugeiconsIcon icon={ComputerTerminal01Icon} strokeWidth={1.5} className="size-7 text-foreground" />
        </span>
        <span className="text-sm font-medium">Your machine</span>
        <span className="text-2xs leading-[14px] text-muted-foreground">agents · model keys · databases</span>
      </div>
      <svg viewBox="0 0 200 72" className="mt-3 h-[72px] w-[200px] overflow-visible">
        <text x="100" y="10" textAnchor="middle" className="fill-success text-[11px] font-semibold">
          Connects out
        </text>
        <line x1="2" y1="26" x2="192" y2="26" className="stroke-success" strokeWidth="1.5" />
        <path d="M186 20 L194 26 L186 32" fill="none" className="stroke-success" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <line x1="8" y1="50" x2="198" y2="50" className="stroke-muted-foreground" strokeWidth="1.25" strokeDasharray="4 4" />
        <path d="M14 44 L6 50 L14 56" fill="none" className="stroke-muted-foreground" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M94 44 L106 56 M106 44 L94 56" className="stroke-destructive" strokeWidth="1.75" strokeLinecap="round" />
        <text x="100" y="70" textAnchor="middle" className="fill-muted-foreground text-[11px] font-medium">
          Nothing comes in
        </text>
      </svg>
      <div className="flex w-32 flex-col items-center gap-2">
        <OtterMark variant="tile" size={64} className="rounded-2xl" />
        <span className="text-sm font-medium">Otterflo</span>
        <span className="text-2xs leading-[14px] text-muted-foreground">sends runs · gets results</span>
      </div>
    </div>
  );
}
