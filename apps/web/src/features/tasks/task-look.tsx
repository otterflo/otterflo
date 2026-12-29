import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Face } from "@otterflo/ui/components/face";
import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { taskPriorityLabels, type TaskAssignee } from "@otterflo/ui/lib/tasks";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { membersQuery } from "@/lib/api/queries";
import { useTaskTeams, type TaskTeam } from "@/lib/api/use-teams";
import { useNow } from "@/lib/use-now";
import { formatDay } from "./format";
import { projectsQuery } from "./queries";
import { changedFilesLabel, workerOf, type TaskReader } from "./task-display";
import type { Project, TaskSummary } from "./types";
import { useTaskReader } from "./use-task-reader";
import { ProjectIcon } from "./work-icons";

/*
 * How a task reads on a board and in a list. All that this needs is asked for once, by the page: a card
 * or a row asks for nothing itself, so a board of 500 makes no more requests than one of five.
 */

export interface TaskLook {
  reader: TaskReader;
  now: Date;
  /** People's pictures, by user id. */
  pictures: ReadonlyMap<string, string | null>;
  projects: ReadonlyMap<string, Project>;
  teams: ReadonlyMap<string, TaskTeam>;
  /** What stands at the right of a task: its team folder on a page of several, its project inside one, nothing inside a project. */
  place: TaskPlaceShown;
}

export type TaskPlaceShown = "team" | "project" | "none";

export function useTaskLook(workspaceId: string, place: TaskPlaceShown): TaskLook {
  const reader = useTaskReader(workspaceId);
  const now = useNow();
  const members = useQuery(membersQuery(workspaceId));
  const projects = useQuery(projectsQuery(workspaceId));
  const { byId: teams } = useTaskTeams();
  const pictures = useMemo(() => new Map((members.data ?? []).map(({ userId, image }) => [userId, image])), [members.data]);
  const projectsById = useMemo(() => new Map((projects.data ?? []).map((project) => [project.id, project])), [projects.data]);
  return useMemo(() => ({ reader, now, pictures, projects: projectsById, teams, place }), [reader, now, pictures, projectsById, teams, place]);
}

/** Whoever has a task, beside their name: the face is only seen. */
export function TaskFace({ who, look, size = 20 }: { who: TaskAssignee; look: Pick<TaskLook, "pictures">; size?: 20 | 28 }) {
  return who.type === "agent" ? (
    <Face agent={{ harness: who.id, name: who.name }} size={size} aria-hidden />
  ) : (
    <Face name={who.name} picture={look.pictures.get(who.id)} size={size} aria-hidden />
  );
}

/** Where a task is, as its page needs it: the icon and the name of its team folder or of its project. */
export function placeOf(task: Pick<TaskSummary, "teamId" | "projectId">, look: Pick<TaskLook, "place" | "teams" | "projects">): { icon: PartIcon; name: string } | null {
  if (look.place === "team") {
    const team = task.teamId ? look.teams.get(task.teamId) : undefined;
    return team ? { icon: <TeamFolderSquare team={team} size={14} />, name: team.name } : null;
  }
  const project = look.place === "project" ? projectOf(task, look) : undefined;
  return project ? { icon: <ProjectIcon project={project} size="xs" />, name: project.name } : null;
}

const projectOf = (task: Pick<TaskSummary, "projectId">, { projects }: Pick<TaskLook, "projects">) => (task.projectId ? projects.get(task.projectId) : undefined);

/** "Otterflo for Riley Moore" where a task names the agent that is on it or did it, else the whole name of whoever has it. */
export function whoInFull(task: TaskSummary): string | null {
  const who = workerOf(task);
  const person = task.running?.startedFor ?? (who?.type === "agent" && task.assignee?.type === "user" ? task.assignee.name : null);
  return who && person ? `${who.name} for ${person}` : (who?.name ?? null);
}

/** "High priority", or nothing when it has none. */
export const priorityText = ({ priority }: Pick<TaskSummary, "priority">): string | null => (priority && priority !== "none" ? `${taskPriorityLabels[priority]} priority` : null);

/** A title longer than this is cut on a card, so its tooltip starts with the whole of it. */
const LONG_TITLE = 48;

/** What a card has no room for, in its tooltip: the ID, the priority, the labels, whole names and where it is. */
export function tipOf(task: TaskSummary, look: Pick<TaskLook, "now" | "teams" | "projects">): string {
  const line = (...facts: (string | null | undefined | false)[]) => facts.filter(Boolean).join(" · ");
  const due = formatDay(task.due, look.now);
  return [
    task.title.length > LONG_TITLE ? task.title : "",
    line(task.id, priorityText(task), task.labels.join(", ")),
    line(whoInFull(task) ?? "No one", due && `Due ${due}`, changedFilesLabel(task)),
    line(task.teamId ? look.teams.get(task.teamId)?.name : null, projectOf(task, look)?.name),
  ]
    .filter(Boolean)
    .join("\n");
}
