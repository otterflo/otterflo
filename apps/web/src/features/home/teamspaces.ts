import { childrenOf, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import type { Team } from "@/lib/api/types";
import type { Project } from "@/features/tasks/types";
import { firstName } from "@/lib/storage/authors";
import { agoText } from "@/features/files/home/reasons";

/*
 * Teamspaces on Home ("Your teamspaces", 3QSS-0) and a teamspace's page (3SGX-0): the teamspaces
 * the person is in, each with its current project and a plain status line, and a teamspace's
 * projects: the folders in its Projects folder, as on disk, with their tasks' progress. Plain
 * TypeScript over the tree and the API's data.
 */

/** The folder in a teamspace that holds its projects: `Projects` (older workspaces: `projects`). */
export const PROJECTS_FOLDER = /^projects$/i;

/** A dot-named file or folder: never shown. */
const hidden = (node: Pick<TreeNode, "name">) => node.name.startsWith(".");

export interface TeamProject {
  /** The project folder's node. */
  nodeId: string;
  name: string;
  path: string;
  rootId: string;
  /** From the tasks API, when it knows the folder: tasks done of all. */
  progress: { done: number; total: number } | null;
  /** The tasks API's project, for its page. */
  project: Project | null;
}

/** A teamspace's projects: the folders inside its Projects folder, by name, with the tasks API's progress. */
export function teamProjects(state: TreeState, team: Pick<Team, "id" | "rootId">, projects: readonly Project[] = []): TeamProject[] {
  const folder = childrenOf(state, team.rootId).find((node) => node.kind === "folder" && PROJECTS_FOLDER.test(node.name));
  if (!folder) return [];
  return childrenOf(state, folder.id)
    .filter((node) => node.kind === "folder" && !hidden(node))
    .map((node) => {
      const path = pathOf(state, node.id) ?? node.path;
      const project =
        projects.find((each) => each.nodeId === node.id) ??
        projects.find((each) => each.path.toLowerCase() === path.toLowerCase() && (each.teamId === null || each.teamId === team.id)) ??
        null;
      return { nodeId: node.id, name: node.name, path, rootId: team.rootId, progress: project ? project.progress : null, project };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** "12 tasks · 5 done", "No tasks yet". */
export function progressLine(progress: { done: number; total: number } | null): string {
  if (!progress || progress.total === 0) return "No tasks yet";
  return `${progress.total} ${progress.total === 1 ? "task" : "tasks"} · ${progress.done} done`;
}

/** 0 to 1, for the bar. */
export function progressShare(progress: { done: number; total: number } | null): number {
  if (!progress || progress.total <= 0) return 0;
  return Math.min(1, Math.max(0, progress.done / progress.total));
}

/** What changed lately, as Home has it (features/files/home/api.ts): only what the cards read. */
export interface TeamActivity {
  rootId: string;
  path: string;
  at: string;
  byMe: boolean;
}

export interface TeamComment {
  rootId: string;
  author: string;
  byMe: boolean;
  at: string;
}

export interface TeamspaceCard {
  team: Team;
  /** The project with the newest change, or the first one; null without projects. */
  project: TeamProject | null;
  status: string;
  /** For the order: newest activity first. */
  lastAt: string | null;
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/**
 * The status line, the first that applies: something of the teamspace waits for the person ("Waiting
 * on your OK"), others' changes today ("4 updates today"), others' comments ("6 comments from Sam"),
 * the last change ("Last change 2h ago"), else "Nothing new this week".
 */
export function statusLine(input: { waiting: number; activity: readonly TeamActivity[]; comments: readonly TeamComment[]; now: Date }): string {
  if (input.waiting > 0) return input.waiting === 1 ? "Waiting on your OK" : `${input.waiting} things waiting on your OK`;
  const today = input.activity.filter((change) => !change.byMe && sameDay(new Date(change.at), input.now)).length;
  if (today > 0) return `${today} ${today === 1 ? "update" : "updates"} today`;
  const others = input.comments.filter((comment) => !comment.byMe);
  if (others.length > 0) {
    const authors = [...new Set(others.map((comment) => comment.author))];
    const count = `${others.length} ${others.length === 1 ? "comment" : "comments"}`;
    return authors.length === 1 ? `${count} from ${firstName(authors[0]!)}` : count;
  }
  const newest = input.activity.reduce<string | null>((best, change) => (!best || change.at > best ? change.at : best), null);
  if (newest) return `Last change ${agoText(newest, input.now)}`;
  return "Nothing new this week";
}

/**
 * Home's teamspace cards: the teamspaces the person is in, General left out when they are in
 * others, newest activity first, each with its current project and status line.
 */
export function teamspaceCards(input: {
  teams: readonly Team[];
  state: TreeState;
  projects: readonly Project[];
  activity: readonly TeamActivity[];
  comments: readonly TeamComment[];
  /** How many waiting items each team has, by team key (`MKT`). */
  waitingByKey: ReadonlyMap<string, number>;
  now: Date;
}): TeamspaceCard[] {
  const mine = input.teams.filter((team) => team.isMember);
  const shown = mine.some((team) => !team.isGeneral) ? mine.filter((team) => !team.isGeneral) : mine;
  const cards = shown.map((team) => {
    const activity = input.activity.filter((change) => change.rootId === team.rootId);
    const comments = input.comments.filter((comment) => comment.rootId === team.rootId);
    const projects = teamProjects(input.state, team, input.projects);
    const newestIn = (project: TeamProject) =>
      activity.filter((change) => change.path === project.path || change.path.startsWith(`${project.path}/`)).reduce<string | null>((best, change) => (!best || change.at > best ? change.at : best), null);
    const ranked = projects.map((project) => ({ project, at: newestIn(project) })).sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
    const lastAt = [...activity.map((change) => change.at), ...comments.map((comment) => comment.at)].reduce<string | null>((best, at) => (!best || at > best ? at : best), null);
    return {
      team,
      project: ranked[0]?.project ?? null,
      status: statusLine({ waiting: input.waitingByKey.get(team.key.toUpperCase()) ?? 0, activity, comments, now: input.now }),
      lastAt,
    };
  });
  return cards.sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.team.name.localeCompare(b.team.name));
}
