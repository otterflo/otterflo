import { useQuery } from "@tanstack/react-query";
import { Link, type LinkProps } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tag } from "@otterflo/ui/components/tag";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { openIn, rowState } from "@/features/code/list";
import { reposOf } from "@/features/code/start";
import { useChanges } from "@/features/code/use-changes";
import { listDesigns } from "@/features/design/designs/list";
import { mountsQuery } from "@/features/github/api";
import { menuIcon, type MenuSection } from "@/features/icons/drawings";
import { isSnoozed } from "@/features/plugins/nudges";
import { ProviderTile } from "@/features/plugins/provider-tile";
import type { TeamPlugins } from "@/features/plugins/types";
import { useRoutineRuns, useRoutines } from "@/features/routines/use-routines";
import { useRunning } from "@/features/runs/use-running";
import { useWorkspaceTasks } from "@/features/tasks/queries";
import { useTaskReader } from "@/features/tasks/use-task-reader";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { codeRow, designsRow, routinesRow, tasksRow, usablePlugins, waitsText } from "./team-rows";

/** How long the rows wait for each other, so that they come together. */
const WAIT_MS = 1_000;
/** Logos in the Plugins row at most. */
const LOGOS = 5;

/**
 * A row for each app that has something of this team folder: what is open there, or its newest thing. A
 * click opens that app with the folder's things; Plugins opens the folder's own plugins, on this page.
 */
export function TeamApps({ team, plugins }: { team: Team; /** Undefined while they load, null when they can't be read. */ plugins: TeamPlugins | null | undefined }) {
  const { me, workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const tasks = useWorkspaceTasks(workspace.id);
  const reader = useTaskReader(workspace.id);
  const routines = useRoutines();
  const runsOf = useRoutineRuns();
  const { rows: runs } = useRunning();
  // A server without GitHub has no such list, and then there is no row.
  const mounts = useQuery({ ...mountsQuery(workspace.id), retry: false });
  const repos = useMemo(() => reposOf(mounts.data ?? [], team.id), [mounts.data, team.id]);
  const code = useChanges(workspace.id, "open", { enabled: repos.length > 0 });
  const waited = useWaited(WAIT_MS);

  const loading = !tree.loaded || tasks.isPending || routines.isPending || mounts.isPending || plugins === undefined;
  if (loading && !waited) return <AppSkeletons />;

  const tasksSay = tasksRow(tasks.data ?? [], team.id, reader);
  const designsSay = designsRow(listDesigns(tree), team.rootId);
  const codeSays = codeRow(repos, openIn(code.counts, repos.map(({ id }) => id)), code.rows, (change) => rowState(change, runs));
  const routinesSay = routinesRow(routines.data ?? [], team.id, me.user.id, runsOf);
  const own = plugins?.plugins ?? [];
  const usable = usablePlugins(own);
  const toConnect = (plugins?.nudges ?? []).filter((nudge) => !isSnoozed(workspace.id, nudge));
  const [toOpen] = toConnect;
  const ofTeam = { search: { team: team.id } as never };
  return (
    <ul aria-label={`In ${team.name}`} className="flex flex-col [&>li:last-child_a]:border-transparent">
      {tasksSay ? (
        <App section="tasks" name="Tasks" to={at.team(team)} waits={waitsText(tasksSay.waits)}>
          {tasksSay.text}
        </App>
      ) : null}
      {designsSay ? (
        <App section="design" name="Designs" to={{ ...at.designs(), ...ofTeam }}>
          {designsSay.text}
        </App>
      ) : null}
      {codeSays ? (
        <App section="code" name="Code" to={repos.length === 1 ? at.repo({ id: repos[0]!.id, repo: repos[0]!.name }) : at.changes("open")} waits={waitsText(codeSays.waits)}>
          {codeSays.text}
        </App>
      ) : null}
      {routinesSay ? (
        <App section="routines" name="Routines" to={{ ...at.routines(), ...ofTeam }} waits={waitsText(routinesSay.waits)}>
          {routinesSay.text}
        </App>
      ) : null}
      {own.length > 0 ? (
        <App
          section="plugins"
          name="Plugins"
          to={{ ...at.teamspace(team), hash: "plugins" }}
          waits={toConnect.length > 1 ? `Connect ${toConnect.length} of yours` : toOpen ? (toOpen.reminder ? `Sign in to ${toOpen.providerName}` : `Connect your ${toOpen.providerName}`) : null}
          end={
            usable.length > 0 ? (
              <span className="flex items-center gap-3 @max-[460px]/page:hidden">
                {usable.slice(0, LOGOS).map(({ provider, providerName, group }) => (
                  <span key={provider} role="img" aria-label={providerName} title={providerName} className="relative flex">
                    <ProviderTile provider={provider} name={providerName} group={group} size={18} />
                  </span>
                ))}
                {usable.length > LOGOS ? <span className="text-xs text-muted-foreground">+{usable.length - LOGOS}</span> : null}
              </span>
            ) : null
          }
        >
          {usable.length > 0 ? "Agents here can use" : "Not available on this server now"}
        </App>
      ) : null}
    </ul>
  );
}

function App({ section, name, to, waits = null, end, children }: { section: MenuSection; name: string; to: LinkProps; waits?: string | null; end?: ReactNode; children: string }) {
  return (
    <li>
      <Link
        {...to}
        onPointerEnter={showCutText}
        className="relative isolate flex h-12 min-w-0 items-center gap-3 border-b border-line-subtle text-foreground outline-none before:absolute before:inset-y-0 before:-inset-x-2 before:-z-1 before:rounded-lg hover:before:bg-accent focus-visible:before:bg-accent active:before:bg-selected-row"
      >
        <ColorIcon name={menuIcon(section)} size={20} />
        <span className="text-[15px] leading-[22px] font-medium">{name}</span>
        <span {...CUT} dir="auto" className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {children}
        </span>
        {waits ? <Tag tone="amber">{waits}</Tag> : null}
        {end}
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

function AppSkeletons() {
  return (
    <div aria-hidden className="flex flex-col">
      {["w-20", "w-40", "w-28"].map((width) => (
        <div key={width} className="flex h-12 items-center gap-3 border-b border-line-subtle last:border-transparent">
          <Skeleton className="size-5" />
          <Skeleton className="h-2.5 w-16" />
          <Skeleton className={`h-2 ${width}`} />
        </div>
      ))}
    </div>
  );
}

function useWaited(ms: number): boolean {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return waited;
}
