"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { ArrowRight01Icon, Folder01Icon } from "@hugeicons/core-free-icons"

import { PropertyPill, TaskAssigneePill, TaskDuePill } from "@otterflo/ui/components/property-pill"
import { TeamSquare } from "@otterflo/ui/components/team-square"

/** Done (green), in progress (indigo) and the rest (grey), in one 6px bar. */
function ProjectProgress({
  done,
  inProgress = 0,
  total,
  className,
  ...props
}: React.ComponentProps<"div"> & { done: number; inProgress?: number; total: number }) {
  const safeTotal = Math.max(total, 1)
  const donePct = (Math.min(done, total) / safeTotal) * 100
  const progressPct = (Math.min(inProgress, Math.max(total - done, 0)) / safeTotal) * 100
  return (
    <div data-slot="project-progress" className={cn("flex items-center gap-3", className)} {...props}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label="Tasks done"
        className="flex h-1.5 w-[280px] shrink-0 gap-0.5"
      >
        {donePct > 0 ? <div className="h-full shrink-0 rounded-[3px] bg-success" style={{ width: `${donePct}%` }} /> : null}
        {progressPct > 0 ? <div className="h-full shrink-0 rounded-[3px] bg-primary" style={{ width: `${progressPct}%` }} /> : null}
        <div className="h-full min-w-0 flex-1 rounded-[3px] bg-border" />
      </div>
      <span className="text-sm whitespace-nowrap text-muted-foreground">
        <span className="font-medium text-foreground">
          {done} of {total} done
        </span>
        {inProgress > 0 ? ` · ${inProgress} in progress` : null}
      </span>
    </div>
  )
}

type ProjectHeaderProps = Omit<React.ComponentProps<"header">, "title"> & {
  team: { name: string; color: string; icon?: IconSvgElement }
  /** The breadcrumb after the team. */
  section?: string
  title: React.ReactNode
  /** One line of purpose. */
  description?: React.ReactNode
  lead?: { name: string; avatarUrl?: string } | null
  /** Already formatted, such as `Dec 12`. */
  targetDate?: string | null
  /** The project's folder, such as `Marketing / Spring launch`. */
  folder?: string
  progress?: { done: number; inProgress?: number; total: number }
  /** Pills open menus; these handlers make them buttons. */
  onLeadClick?: () => void
  onTargetDateClick?: () => void
  onFolderClick?: () => void
}

/*
 * Project header (Paper board 07): a project is a folder in its team folder. Breadcrumb, a
 * 20px title, one line of purpose, the lead and target as pills, then progress: done (green)
 * and in progress (indigo). Put the line tabs (Overview, Tasks, Files) in `children`.
 */
function ProjectHeader({
  team,
  section = "Projects",
  title,
  description,
  lead,
  targetDate,
  folder,
  progress,
  onLeadClick,
  onTargetDateClick,
  onFolderClick,
  className,
  children,
  ...props
}: ProjectHeaderProps) {
  return (
    <header data-slot="project-header" className={cn("flex flex-col gap-3", className)} {...props}>
      <nav aria-label="Breadcrumb" className="flex h-5 items-center gap-1.5 text-sm text-muted-foreground">
        <TeamSquare color={team.color} icon={team.icon} size={16} />
        <span>{team.name}</span>
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} className="size-3.5 shrink-0" aria-hidden />
        <span>{section}</span>
      </nav>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-foreground">{title}</h1>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {lead || targetDate || folder ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {lead ? (
            <TaskAssigneePill
              assignee={{ type: "user", id: lead.name, name: lead.name }}
              avatarUrl={lead.avatarUrl}
              onClick={onLeadClick}
            />
          ) : null}
          {targetDate ? <TaskDuePill due={targetDate} onClick={onTargetDateClick} /> : null}
          {folder ? (
            <PropertyPill
              icon={<HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} aria-hidden />}
              onClick={onFolderClick}
            >
              {folder}
            </PropertyPill>
          ) : null}
        </div>
      ) : null}
      {progress ? <ProjectProgress className="pt-1" {...progress} /> : null}
      {children}
    </header>
  )
}

export { ProjectHeader, ProjectProgress }
export type { ProjectHeaderProps }
