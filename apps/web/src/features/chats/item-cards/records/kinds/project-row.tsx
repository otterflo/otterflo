import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { teamsQuery } from "@/lib/api/queries";
import { openingHref, projectTasksOpening } from "@/shell/open-item";
import { formatDay } from "@/features/tasks/format";
import { projectsQuery, tasksQuery } from "@/features/tasks/queries";
import type { Project } from "@/features/tasks/types";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { ONCE, useItems, useOpening } from "../../item-resolve";
import { projectSplit, projectTrailing } from "../record-facts";
import { RecordPanel, RecordStatusBar } from "../record-panel";
import { RecordProgress, RecordRow, RecordRowSkeleton } from "../record-row";
import { joinFacts, type RecordKindProps } from "./common";

/*
 * A project's row (Paper "Chat · Record cards library", 01 and 02): its mark, name and team, its
 * progress bar and done/total. Open: the agent's note, its tasks as one bar split by where they
 * stand, then View tasks (its Tasks tab) and Open project.
 */

export function ProjectRecord({ projectId, rowId, note, fallback }: RecordKindProps & { projectId: string }) {
  const items = useItems();
  const projects = useQuery(projectsQuery(items.workspaceId));
  if (projects.isPending) return <RecordRowSkeleton />;
  const project = projects.data?.find((candidate) => candidate.id === projectId);
  return project ? <ProjectRow project={project} rowId={rowId} note={note} /> : <>{fallback}</>;
}

/** A project as its row, once it is known (from Work, or from its folder in the tree). */
export function ProjectRow({ project, rowId, note }: { project: Project; rowId: string; note?: ReactNode }) {
  const items = useItems();
  const opening = useOpening();
  const teams = useQuery(teamsQuery(items.workspaceId));
  const team = project.teamId ? teams.data?.find((candidate) => candidate.id === project.teamId)?.name : undefined;
  // In Files, its folder in the tree.
  const go = opening({ kind: "project", project, folder: project.nodeId ? { id: project.nodeId, name: project.name } : null });
  const trailing = projectTrailing(project);
  return (
    <RecordRow
      id={rowId}
      kind="project"
      href={go.href}
      onGo={go.onOpen}
      icon={<ProjectIcon project={project} />}
      title={project.name}
      suffix={team}
      lane={project.progress.total ? <RecordProgress done={project.progress.done} total={project.progress.total} /> : null}
      trailing={trailing}
      tooltip={joinFacts(project.name, team, trailing.text) ?? project.name}
    >
      <ProjectPanel project={project} note={note} go={go} />
    </RecordRow>
  );
}

function ProjectPanel({ project, note, go }: { project: Project; note?: ReactNode; go: { href: string; onOpen: () => void } }) {
  const items = useItems();
  // The project's tasks, as its Tasks tab lists them: only to split the bar.
  const tasks = useQuery({ ...tasksQuery(items.workspaceId, { projectId: project.id }), ...ONCE });
  const tab = projectTasksOpening(project);
  const due = formatDay(project.targetDate, items.now);
  return (
    <RecordPanel
      note={note}
      primary={{ label: "View tasks", href: openingHref(items.place.slug, tab), onOpen: () => items.open(tab) }}
      secondary={{ label: "Open project", ...go }}
      meta={joinFacts(project.lead ? `${project.lead.name} leads` : null, due ? `Due ${due}` : null)}
    >
      {tasks.data && tasks.data.length ? <RecordStatusBar split={projectSplit(tasks.data)} /> : null}
    </RecordPanel>
  );
}
