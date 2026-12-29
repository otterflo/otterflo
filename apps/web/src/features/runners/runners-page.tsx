import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ListRow } from "@otterflo/ui/components/list-row";
import { OtterLogo } from "@otterflo/ui/components/otter-face";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { Tag } from "@otterflo/ui/components/tag";
import { Add01Icon, ArrowUpRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useNow } from "@/features/chats/use-now";
import { healthLine } from "@/features/run-locations/words";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError } from "@/features/settings/settings-page";
import { LoadingRows } from "@/features/tools/loading-rows";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { guideUrl } from "@/lib/guide";
import { usePageKey } from "@/lib/page-keys";
import { useRunners } from "./api";
import { servesWords, useServedAgents } from "./runner-bits";
import { RunnerMark } from "./runner-mark";
import { ManagersOnly, RunnerScreen } from "./runner-screen";
import { useRunnersAt } from "./routes";
import { activeRunsText, countText, presenceOf, statusLine } from "./status";
import { MAX_RUNNERS, type Runner } from "./types";

/** How runners work: the user guide's page (docs/guide/runner.md). */
export const RUNNERS_DOCS_URL = guideUrl("runner");

/**
 * Runners: the workspace's own computers and servers, what each serves and what runs on it now. For owners
 * and admins only, as the API has it.
 */
export function RunnersPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const allowed = canManageWorkspace(workspace.role);
  // Every 10 seconds: a runner coming online or going quiet shows without a reload.
  const { runners, query } = useRunners(workspace.id, workspace.role, { poll: 10_000 });
  const now = new Date(useNow(15_000));
  const full = runners.length >= MAX_RUNNERS;
  const at = useRunnersAt();
  const add = () => void navigate(at.add());
  const addKey = usePageKey("mod+enter");

  return (
    <RunnerScreen width="list">
      <PageTitle
        count={runners.length > 0 ? countText(runners.length, MAX_RUNNERS) : null}
        actions={
          runners.length > 0 ? (
            <Button size="page" shortcut={addKey} disabled={full} title={full ? `A workspace has at most ${MAX_RUNNERS} runners.` : undefined} onClick={add}>
              Add a runner
            </Button>
          ) : null
        }
      >
        Runners
      </PageTitle>
      <p className="pt-1 text-sm text-muted-foreground">
        Your own computers and servers that run {workspace.name}’s agents and reach its databases. They connect out to Otterflo, and their model keys and database passwords stay on them.{" "}
        {runners.length > 0 ? <HowTheyWork className="text-link">How runners work</HowTheyWork> : null}
      </p>
      <div className="flex min-w-0 flex-col pt-6">
        {!allowed ? (
          <ManagersOnly>Only owners and admins see runners.</ManagersOnly>
        ) : query.isPending ? (
          <LoadingRows label="Loading the runners" />
        ) : query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : runners.length === 0 ? (
          <EmptyRunners addKey={addKey} onAdd={add} />
        ) : (
          <div role="list" aria-label="Runners" className="flex flex-col">
            {runners.map((runner) => (
              <RunnerRow key={runner.id} runner={runner} workspaceId={workspace.id} now={now} />
            ))}
          </div>
        )}
      </div>
    </RunnerScreen>
  );
}

function HowTheyWork({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <a href={RUNNERS_DOCS_URL} target="_blank" rel="noreferrer" className={cn("rounded-sm outline-none hover:underline focus-visible:underline", className)}>
      {children}
    </a>
  );
}

/** What is wrong with it, or null. */
function trouble(runner: Runner): string | null {
  if (runner.needsUpdate) return "Needs an update";
  const health = healthLine(runner.health);
  return health && !health.ok ? health.text : null;
}

export function RunnerRow({ runner, workspaceId, now }: { runner: Runner; workspaceId: string; now: Date }) {
  const presence = presenceOf(runner);
  const active = activeRunsText(runner);
  const at = useRunnersAt();
  const online = presence === "online";
  const wrong = trouble(runner);
  const agents = useServedAgents(workspaceId, runner.serves.agents);
  return (
    <div role="listitem">
      <ListRow
        picture={<RunnerMark presence={presence} size="md" />}
        title={runner.name}
        // One fact, so that a narrow page cuts its end and not the first words.
        note={(presence === "never" ? ["Never connected", "Set it up"] : [online ? "" : statusLine(runner, now), ...servesWords(runner.serves, agents)]).filter(Boolean).join(" · ")}
        tags={
          <>
            {wrong ? <Tag tone="red">{wrong}</Tag> : null}
            {active ? <Tag tone="gray">{active}</Tag> : null}
            {runner.members ? (
              <span className="contents @max-[560px]/page:hidden">
                <Tag tone="gray">Open to members</Tag>
              </span>
            ) : null}
            {online ? <Tag tone="green">Online</Tag> : presence === "offline" ? <Tag tone="gray">Offline</Tag> : null}
          </>
        }
        render={<Link {...at.runner(runner)} />}
      />
    </div>
  );
}

/** No runner yet: a picture of what one does. The machine connects out to Otterflo, and nothing comes in. */
function EmptyRunners({ addKey, onAdd }: { addKey: string | undefined; onAdd: () => void }) {
  return (
    <div className="flex flex-col items-center gap-6 rounded-xl border border-line-raised bg-card px-5 pt-12 pb-10 text-center">
      <DialOutDiagram />
      <div className="flex max-w-md flex-col gap-1.5">
        <h2 className="text-[15px] leading-[22px] font-semibold">No runners yet</h2>
        <p className="text-sm text-muted-foreground">
          Run agents on your own computer or server, with its own model keys, and keep database passwords on that machine.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button size="page" shortcut={addKey} onClick={onAdd}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          Add a runner
        </Button>
        <a href={RUNNERS_DOCS_URL} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "outline", size: "page" }))}>
          How runners work
          <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.75} data-icon="inline-end" className="size-3" />
        </a>
      </div>
    </div>
  );
}

function DialOutDiagram() {
  return (
    <div aria-hidden className="flex items-start gap-4 @max-[560px]/page:hidden">
      <div className="flex w-32 flex-col items-center gap-2">
        <span className="flex size-16 items-center justify-center rounded-2xl bg-muted">
          <ColorIcon name="computer" size={28} />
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
        <OtterLogo size={64} />
        <span className="text-sm font-medium">Otterflo</span>
        <span className="text-2xs leading-[14px] text-muted-foreground">sends runs · gets results</span>
      </div>
    </div>
  );
}
