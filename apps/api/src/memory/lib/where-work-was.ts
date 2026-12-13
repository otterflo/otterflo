// Where the work was (contracts/memory.md, "Where the work was"): the teamspace, and the project
// inside it, that a chat's or a task's work actually touched, which bounds what extraction may
// save outside the person's own memory. Framework-free.
import type { MemoryScope } from './memory-scope.js';

/** A teamspace: its folder's share root. */
export interface TeamPlace {
  teamId: string;
  rootId: string;
  name: string;
  general: boolean;
}

/** A project: the folder that holds its project.md. */
export interface ProjectPlace {
  projectId: string;
  rootId: string;
  /** Its folder's workspace path, `/Fernway/Projects/Spring launch`. */
  folder: string;
  name: string;
}

/** Something the work touched: a share root, and the path when it is known. */
export interface Touched {
  rootId: string;
  path?: string | null;
}

/**
 * `one`: everything touched sits in one teamspace (and `project` when it all sits in one project).
 * `mixed`: more than one teamspace, or a step that counted as every folder. `none`: nothing in a
 * teamspace was touched.
 */
export type WorkPlace = { kind: 'none' } | { kind: 'mixed'; teams: TeamPlace[] } | { kind: 'one'; team: TeamPlace; project: ProjectPlace | null };

const lower = (path: string) => path.normalize('NFC').toLowerCase().replace(/\/+$/, '');
const inside = (path: string, folder: string) => {
  const a = lower(path);
  const b = lower(folder);
  return a === b || a.startsWith(`${b}/`);
};

/**
 * Where the work was, from what it touched: only team folders count (a person's Private, a chat's
 * own files, plugin accounts and data sources have no teamspace of their own). `unplaced` (a step
 * that counts as every folder: a search, a shell command) makes it mixed.
 */
export function whereTheWorkWas(touched: readonly Touched[], teams: readonly TeamPlace[], projects: readonly ProjectPlace[], options: { unplaced?: boolean } = {}): WorkPlace {
  const byRoot = new Map(teams.map((team) => [team.rootId, team]));
  const inTeams = touched.filter((item) => byRoot.has(item.rootId));
  const touchedTeams = [...new Map(inTeams.map((item) => [item.rootId, byRoot.get(item.rootId)!])).values()];
  if (options.unplaced) return { kind: 'mixed', teams: touchedTeams };
  if (!touchedTeams.length) return { kind: 'none' };
  if (touchedTeams.length > 1) return { kind: 'mixed', teams: touchedTeams };
  const team = touchedTeams[0]!;
  // The project too, when every touched item's path is known and inside one project's folder.
  const candidates = projects.filter((project) => project.rootId === team.rootId);
  let project: ProjectPlace | null = null;
  for (const item of inTeams) {
    const found = item.path ? (candidates.filter((candidate) => inside(item.path!, candidate.folder)).sort((a, b) => b.folder.length - a.folder.length)[0] ?? null) : null;
    if (!found || (project && project.projectId !== found.projectId)) {
      project = null;
      break;
    }
    project = found;
  }
  return { kind: 'one', team, project };
}

/** A candidate's scope as the model named it. */
export interface NamedScope {
  scope: MemoryScope;
  /** The teamspace the model named, by name. */
  team?: string | null;
}

/** Where a candidate goes, held to where the work was. */
export interface HeldScope {
  scope: MemoryScope;
  teamId: string | null;
  projectId: string | null;
  /** For a personal one the work's place kept personal: the teamspace it is about. */
  shareTo: string | null;
}

/**
 * Holds a candidate to where the work was (contracts/memory.md, "After the model", 3): a teamspace
 * or project candidate goes to the place's teamspace or project, whatever the model named; the
 * workspace only from General; with mixed or no place, personal, with `shareTo` when the model
 * named one of the touched teamspaces.
 */
export function holdToPlace(candidate: NamedScope, place: WorkPlace): HeldScope {
  const personal = (shareTo: string | null): HeldScope => ({ scope: 'personal', teamId: null, projectId: null, shareTo });
  if (candidate.scope === 'personal') return personal(null);
  if (place.kind !== 'one') {
    const named = candidate.team?.trim().toLowerCase();
    const team = place.kind === 'mixed' && named ? place.teams.find((candidateTeam) => candidateTeam.name.toLowerCase() === named) : undefined;
    return personal(team ? `team:${team.teamId}` : null);
  }
  const { team, project } = place;
  if (candidate.scope === 'workspace' && team.general) return { scope: 'workspace', teamId: null, projectId: null, shareTo: null };
  if (candidate.scope === 'project' && project) return { scope: 'project', teamId: team.teamId, projectId: project.projectId, shareTo: null };
  return { scope: 'team', teamId: team.teamId, projectId: null, shareTo: null };
}

/** How the prompt says where the work was. */
export function describePlace(place: WorkPlace): string {
  if (place.kind === 'none') return 'nowhere in a team folder';
  if (place.kind === 'mixed') return place.teams.length ? `mixed: ${place.teams.map((team) => team.name).join(', ')}` : 'mixed';
  return place.project ? `${place.team.name} · ${place.project.name}` : place.team.name;
}
