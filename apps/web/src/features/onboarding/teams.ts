/**
 * The team folders of a new company's second step: what its kind of company suggests, as rows the
 * person switches, renames and adds to (contracts/onboarding.md, "Teams"). A folder that is made
 * stays as it is here: from then on it is renamed where folders are.
 */
import type { Team, TeamColor } from "@/lib/api/types";
import { teamNameProblem } from "@/features/settings/team-form";
import { TEAM_COLOR_ORDER } from "./business-types";
import type { PlannedFolder } from "./finish-setup";
import type { SuggestedTeam } from "./types";

export interface TeamRow {
  key: string;
  name: string;
  color: TeamColor;
  icon: string;
  starters: string[];
  on: boolean;
  note: string | null;
  /** Added by the person, not suggested. */
  added: boolean;
  /** Switched, renamed or given to somebody by the person, so the suggestions of another kind of company leave it alone. */
  touched?: boolean;
  /** The folder's team, once it is made. */
  teamId?: string;
}

/** What setup makes at most, General not counted. */
export const MAX_TEAMS = 12;

/** `off`: the folders were chosen before, so what isn't made of these was not wanted. */
export function rowsFromSuggestions(suggested: readonly SuggestedTeam[], { off = false } = {}): TeamRow[] {
  return suggested.map((team) => ({ ...team, starters: [...team.starters], on: team.on && !off, added: false }));
}

/** The rows, with a mark on the folders that people were put in. */
export function withPeople(rows: readonly TeamRow[], people: readonly { folder: string | null; checked?: boolean }[]): TeamRow[] {
  const used = new Set(people.filter((person) => person.checked !== false).map((person) => person.folder));
  return rows.map((row) => (used.has(row.key) ? { ...row, touched: true } : row));
}

/** Another kind of company: its suggestions, beside every folder that is made, added or touched already. */
export function withSuggestions(rows: readonly TeamRow[], suggested: readonly SuggestedTeam[]): TeamRow[] {
  const stays = rows.filter((row) => row.teamId || row.added || row.touched);
  const fresh = rowsFromSuggestions(suggested).filter((team) => !stays.some((row) => row.key === team.key || sameName(row.name, team.name)));
  return [...stays.filter((row) => !row.added), ...fresh, ...stays.filter((row) => row.added)];
}

/**
 * The rows with the folders this workspace has: one that is made is on for good, and one that has no
 * row yet gets one. So what another tab made shows too, and what was made when an answer got lost.
 */
export function withMade(rows: readonly TeamRow[], teams: readonly Pick<Team, "id" | "name" | "color" | "icon" | "isGeneral">[]): TeamRow[] {
  const made = teams.filter((team) => !team.isGeneral);
  const shown = new Set<string>();
  const known = rows.map(({ teamId, ...row }): TeamRow => {
    const team = made.find((item) => item.id === teamId) ?? made.find((item) => sameName(item.name, row.name));
    if (!team || shown.has(team.id)) return row;
    shown.add(team.id);
    return { ...row, name: team.name, color: team.color, icon: team.icon, on: true, teamId: team.id };
  });
  const others = made.filter((team) => !shown.has(team.id));
  return [...known, ...others.map(({ id, name, color, icon }) => ({ key: id, name, color, icon, starters: [], on: true, note: null, added: true, teamId: id }))];
}

export function toggleTeam(rows: readonly TeamRow[], key: string, on: boolean): TeamRow[] {
  return rows.map((row) => (row.key === key ? { ...row, on, touched: true } : row));
}

/** A folder the person added looks like what its name says; a suggested one keeps its icon under any name. */
export function renameTeam(rows: readonly TeamRow[], key: string, name: string): TeamRow[] {
  return rows.map((row) => (row.key === key ? { ...row, name, touched: true, ...(row.added ? { icon: iconForName(name) } : null) } : row));
}

/** A new team, on, with the next color no team uses yet. Its key is new among the rows. */
export function addTeam(rows: readonly TeamRow[], name = ""): { rows: TeamRow[]; key: string } {
  const used = new Set(rows.filter((row) => row.on).map((row) => row.color));
  const color = TEAM_COLOR_ORDER.find((candidate) => !used.has(candidate)) ?? TEAM_COLOR_ORDER[rows.length % TEAM_COLOR_ORDER.length]!;
  let index = rows.length + 1;
  while (rows.some((row) => row.key === `added-${index}`)) index += 1;
  const key = `added-${index}`;
  return { rows: [...rows, { key, name, color, icon: iconForName(name), starters: [], on: true, note: null, added: true }], key };
}

/** A team the person added and never named goes away again. */
export function dropEmptyAdded(rows: readonly TeamRow[]): TeamRow[] {
  return rows.filter((row) => !(row.added && !row.name.trim()));
}

/**
 * The icon the API gives a team by the words in its name, first match first. The rules are the API's
 * own (apps/api/src/teams/lib/team-icons.ts), so a folder's picture and color stay when it is made.
 */
const ICON_BY_NAME: ReadonlyArray<[RegExp, string]> = [
  [/success|support|service|help/, "support"],
  [/market|brand|growth|content|social/, "megaphone"],
  [/sales|revenue|deal|partner/, "chart"],
  [/dev|eng|code|platform|infra|product/, "code"],
  [/data|analytic|insight|research/, "data"],
  [/design|creative|ux|ui\b/, "design"],
  [/financ|account|billing|money/, "money"],
  [/legal|compliance|contract/, "legal"],
  [/ops|operation|business/, "briefcase"],
];

export function iconForName(name: string): string {
  const lower = name.toLowerCase();
  return ICON_BY_NAME.find(([words]) => words.test(lower))?.[1] ?? "people";
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The problem with a row's name, counting other rows that are on. */
export function rowProblem(rows: readonly TeamRow[], row: TeamRow): string | null {
  if (row.teamId) return null;
  const problem = teamNameProblem(row.name);
  if (problem) return problem;
  if (sameName(row.name, "General")) return "General is there already.";
  return rows.some((other) => other.on && other.key !== row.key && sameName(other.name, row.name)) ? "Two teams can't share a name." : null;
}

export const teamsOn = (rows: readonly TeamRow[]) => rows.filter((row) => row.on && row.name.trim());

/** Every problem with the rows that are on, by key; empty when they can be created. */
export function teamsProblems(rows: readonly TeamRow[]): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const row of rows.filter((item) => item.on)) {
    const problem = rowProblem(rows, row);
    if (problem) problems[row.key] = problem;
  }
  return problems;
}

/** Whose name has to change before the folders can be made. Of several it is the last: with two of one name, that is the one that came later. */
export function rowToFix(rows: readonly TeamRow[]): TeamRow | undefined {
  const problems = teamsProblems(rows);
  return rows.filter((row) => problems[row.key]).at(-1);
}

/** The folders the company gets: the rows that are on. */
export function plannedFolders(rows: readonly TeamRow[]): PlannedFolder[] {
  return teamsOn(rows).map(({ key, name, color, icon, starters, teamId, added, touched }) => ({
    key,
    name: name.trim(),
    color,
    icon,
    starters,
    ...(teamId ? { teamId } : null),
    ...(added || touched ? { own: true } : null),
  }));
}

/** On the button that changes what is suggested: "For a software company". */
export function companyKindLabel(businessType: string): string {
  switch (businessType) {
    case "software":
      return "For a software company";
    case "agency":
      return "For an agency";
    case "ecommerce":
      return "For an online store";
    case "healthcare":
      return "For a healthcare company";
    case "services":
      return "For a professional services firm";
    case "nonprofit":
      return "For a nonprofit";
    case "education":
      return "For an education company";
    default:
      return "What kind of company?";
  }
}

/** What a new folder starts with, in words: "Starts with incidents and architecture.md". */
export function startersLabel(starters: readonly string[]): string | null {
  const names = starters.map((starter) => starter.replace(/\/$/, ""));
  if (names.length === 0) return null;
  return `Starts with ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`}`;
}
