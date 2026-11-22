import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { initials } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { TeamFolderSquare, teamIcon } from "@/features/files/file-icon";
import type { AgentLogoSource } from "./agent-catalog";

/*
 * Small pieces the task screens share: the page header and its breadcrumb, people's marks,
 * agent logos, the board icon and the teams the person can work in.
 */

/** A team as the API sends it: teams gain `key` (MKT) with the tasks API. */
export type TaskTeam = Team & { key?: string };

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

export { TeamFolderSquare, teamIcon };

/** The page header (W13–W20): 44 high, breadcrumb or title at the left, actions at the right. */
export function PageHeader({ children, actions, className }: { children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <header className={cn("flex h-11 shrink-0 items-center gap-2 border-b border-border pr-3 pl-4", className)}>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
      {actions}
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
export function Breadcrumb({ team, crumbs }: { team: Pick<Team, "name" | "isGeneral" | "color"> | null | undefined; crumbs: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
      {team ? <TeamFolderSquare team={team} size={16} /> : null}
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
                className="truncate text-sm text-muted-foreground transition-colors hover:text-foreground"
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

/** A person's initials in a grey circle: 16 in pills and headers, 20 in activity. */
export function PersonMark({ name, size = 16, className }: { name: string; size?: 16 | 20 | 22; className?: string }) {
  return (
    <Avatar size={size === 16 ? "2xs" : "xs"} className={cn(size === 22 && "size-[22px]", className)} aria-label={name}>
      <AvatarFallback>{initials(name, 1)}</AvatarFallback>
    </Avatar>
  );
}

/** An agent's wand tile, as on cards and in activity (never a robot). */
export { AgentTile };

/**
 * An agent's real logo for the picker: a full tile as it comes, a glyph on a white tile with a
 * hairline, the otter for the built-in agent, the wand for agents without a logo.
 */
export function AgentLogo({
  logo,
  builtIn = false,
  size = 18,
  className,
}: {
  logo: AgentLogoSource | null;
  builtIn?: boolean;
  size?: 16 | 18 | 20;
  className?: string;
}) {
  const radius = size === 16 ? 4 : 5;
  if (builtIn) return <OtterMark size={size} className={className} />;
  if (!logo) return <AgentTile size={size === 16 ? "xs" : "sm"} className={className} />;
  if (logo.tile) {
    return (
      <img
        src={logo.src}
        alt=""
        aria-hidden
        width={size}
        height={size}
        draggable={false}
        className={cn("shrink-0 object-contain", className)}
        style={{ width: size, height: size, borderRadius: radius }}
      />
    );
  }
  const inner = Math.round(size * (logo.scale ?? 0.62));
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center border border-border bg-white", className)}
      style={{ width: size, height: size, borderRadius: radius }}
    >
      <img src={logo.src} alt="" width={inner} height={inner} draggable={false} className="object-contain" style={{ width: inner, height: inner }} />
    </span>
  );
}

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

/** A grey empty state in the middle of a view: one line and an optional action. */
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
