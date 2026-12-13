"use client"

import * as React from "react"
import { cn } from "cn"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { ArrowRight01Icon, Folder01Icon } from "@hugeicons/core-free-icons"

import { PropertyPill, TaskAssigneePill, TaskDuePill } from "@otterflo/ui/components/property-pill"
import { TeamSquare } from "@otterflo/ui/components/team-square"

/** One segment per task on small projects, and a continuous track for longer lists. */
function ProjectProgress({
  done,
  inProgress = 0,
  total,
  className,
  ...props
}: React.ComponentProps<"div"> & { done: number; inProgress?: number; total: number }) {
  const complete = Math.max(0, Math.min(done, total))
  const active = Math.max(0, Math.min(inProgress, total - complete))
  const summary = total > 0 ? `${complete} of ${total} done${active ? ` · ${active} in progress` : ""}` : "No tasks yet"
  return (
    <div data-slot="project-progress" className={cn("flex min-w-0 flex-col gap-2", className)} {...props}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs">
        <span className="font-medium text-foreground">Progress</span>
        <span className="text-muted-foreground tabular-nums">{summary}</span>
      </div>
      {total > 0 ? (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={complete}
          aria-valuetext={summary}
          aria-label="Tasks done"
          className="flex h-1.5 gap-1 overflow-hidden rounded-sm"
        >
          {total <= 24 ? (
            Array.from({ length: total }, (_, index) => (
              <span
                key={index}
                className={cn(
                  "flex-1 rounded-[2px]",
                  index < complete ? "bg-primary" : index < complete + active ? "bg-primary/35" : "bg-border"
                )}
              />
            ))
          ) : (
            <span className="flex flex-1 bg-border">
              <span className="bg-primary" style={{ width: `${(complete / total) * 100}%` }} />
              <span className="bg-primary/35" style={{ width: `${(active / total) * 100}%` }} />
            </span>
          )}
        </div>
      ) : null}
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
 * 20px title, one line of purpose, the lead and target as pills, then progress in two shades
 * of the workspace accent. Put the line tabs (Overview, Tasks, Files) in `children`.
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
