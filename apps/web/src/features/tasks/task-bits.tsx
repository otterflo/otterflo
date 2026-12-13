import { useQuery } from "@tanstack/react-query";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { Link } from "@tanstack/react-router";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import type { TeamSquareSize } from "@otterflo/ui/components/team-square";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { initials } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { WindowControlsSlot, windowDragRegion, useLeadingPadding } from "@/shell/window-chrome";
import { LeadingPanelToggle } from "@/shell/side-panel-header";

/*
 * Small pieces the task screens share: the page header and its breadcrumb, people's marks, the
 * agents' otter, team symbols, the board icon and the teams the person can work in. Agents' real
 * logos are lib/agents' AgentLogo.
 */

/** A team as the API sends it: its task key (MKT) and the name of its icon (`megaphone`). */
export type TaskTeam = Team & { key?: string; icon?: string };

/** The teams whose tasks the person can see: General and their teams; every team for owners and admins. */
export function useTaskTeams(): { teams: TaskTeam[]; byId: ReadonlyMap<string, TaskTeam>; loading: boolean } {
  const { workspace } = useActiveWorkspace();
  const { data, isPending } = useQuery(teamsQuery(workspace.id));
  return useMemo(() => {
    const all = (data ?? []) as TaskTeam[];
    const admin = workspace.role === "owner" || workspace.role === "admin";
    const teams = [...all]
      .filter((team) => team.isGeneral || team.isMember || admin)
      .sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
    return { teams, byId: new Map(all.map((team) => [team.id, team])), loading: isPending };
  }, [data, isPending, workspace.role]);
}

/** The same standalone mark as the team folder in Home. */
export function TaskTeamSquare({
  team,
  size = 16,
  className,
}: {
  team: (Pick<TaskTeam, "color" | "icon" | "isGeneral"> & Partial<Pick<TaskTeam, "name" | "customIcon">>) | null | undefined;
  size?: TeamSquareSize;
  className?: string;
}) {
  return <TeamFolderSquare team={team} size={size} className={className} />;
}

/** The page header (W13–W20): 40 high, as every pane's top row, breadcrumb or title at the left, actions at the right. It moves the window in the Otterflo app. */
export function PageHeader({ children, actions, className }: { children: ReactNode; actions?: ReactNode; className?: string }) {
  const paddingLeft = useLeadingPadding(16);
  return (
    <header {...windowDragRegion()} className={cn("@container/task-bar flex h-10 shrink-0 items-center gap-2 border-b border-border pr-3", className)} style={{ paddingLeft }}>
      <LeadingPanelToggle />
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
      {actions}
      <WindowControlsSlot />
    </header>
  );
}

export interface Crumb {
  label: string;
  /** A link for every crumb but the last. */
  to?: string;
  params?: Record<string, string>;
  search?: Record<string, unknown>;
}

/** Team › section › page, with the team's square first. The last crumb is the page. */
export function Breadcrumb({ team, crumbs }: { team: Pick<TaskTeam, "isGeneral" | "color" | "icon"> | null | undefined; crumbs: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
      {team ? <TaskTeamSquare team={team} size={16} /> : null}
      {crumbs.map((crumb, index) => {
        const last = index === crumbs.length - 1;
        return (
          <Fragment key={`${crumb.label}-${index}`}>
            {index > 0 ? (
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            ) : null}
            {last || !crumb.to ? (
              <span className={cn("truncate text-sm", last ? "font-medium text-foreground" : "text-muted-foreground")} aria-current={last ? "page" : undefined}>
                {crumb.label}
              </span>
            ) : (
              <Link
                to={crumb.to}
                params={crumb.params as never}
                search={crumb.search as never}
                className="truncate rounded-sm text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:underline-offset-4"
              >
                {crumb.label}
              </Link>
            )}
          </Fragment>
        );
      })}
    </nav>
  );
}

/** A person's initials in a gray circle: 16 in pills and headers, 20 in activity. */
export function PersonMark({ name, size = 16, className }: { name: string; size?: 16 | 20 | 22; className?: string }) {
  return (
    <Avatar size={size === 16 ? "2xs" : "xs"} className={cn(size === 22 && "size-[22px]", className)} aria-label={name}>
      <AvatarFallback>{initials(name, 1)}</AvatarFallback>
    </Avatar>
  );
}

/** An agent's otter tile, as on cards and in activity. */
export { AgentTile };

/** The board view's icon (W13): two lanes, one fuller than the other. */
export function BoardViewIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className={cn("size-4 shrink-0", className)}>
      <path
        d="M4 6.5C4 5.12 5.12 4 6.5 4H7.5C8.88 4 10 5.12 10 6.5V17.5C10 18.88 8.88 20 7.5 20H6.5C5.12 20 4 18.88 4 17.5V6.5Z"
        stroke="currentColor"
        strokeWidth={strokeWidth}
      />
      <path
        d="M14 6.5C14 5.12 15.12 4 16.5 4H17.5C18.88 4 20 5.12 20 6.5V11.5C20 12.88 18.88 14 17.5 14H16.5C15.12 14 14 12.88 14 11.5V6.5Z"
        stroke="currentColor"
        strokeWidth={strokeWidth}
      />
    </svg>
  );
}

/** The time now, ticking every `intervalMs`, for "4m" and "4 min ago". */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** A gray empty state in the middle of a view: one line and an optional action. */
export function EmptyState({ title, note, action, icon }: { title: string; note?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 pb-16 text-center">
      {icon ? (
        <span className="flex size-8 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">{icon}</span>
      ) : null}
      <div className="flex flex-col items-center gap-1">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {note ? <p className="max-w-80 text-xs text-muted-foreground">{note}</p> : null}
      </div>
      {action}
    </div>
  );
}
