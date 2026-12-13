/**
 * W57's rules: the suggested teams as rows the person toggles, renames and adds to, and what
 * `POST /v1/workspaces/:id/onboarding/teams` gets (contracts/onboarding.md, "Teams").
 */
import type { TeamColor } from "@/lib/api/types";
import { teamNameProblem } from "@/features/settings/team-form";
import { TEAM_COLOR_ORDER } from "./business-types";
import type { SuggestedTeam, TeamsInput } from "./types";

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
}

export const MAX_TEAMS = 12;

export function rowsFromSuggestions(suggested: readonly SuggestedTeam[]): TeamRow[] {
  return suggested.map((team) => ({ ...team, starters: [...team.starters], added: false }));
}

export function toggleTeam(rows: readonly TeamRow[], key: string, on: boolean): TeamRow[] {
  return rows.map((row) => (row.key === key ? { ...row, on } : row));
}

export function renameTeam(rows: readonly TeamRow[], key: string, name: string): TeamRow[] {
  return rows.map((row) => (row.key === key ? { ...row, name } : row));
}

/** A new team, on, with the next color no team uses yet. Its key is new among the rows. */
export function addTeam(rows: readonly TeamRow[], name = ""): { rows: TeamRow[]; key: string } {
  const used = new Set(rows.filter((row) => row.on).map((row) => row.color));
  const color = TEAM_COLOR_ORDER.find((candidate) => !used.has(candidate)) ?? TEAM_COLOR_ORDER[rows.length % TEAM_COLOR_ORDER.length]!;
  let index = rows.length + 1;
  while (rows.some((row) => row.key === `added-${index}`)) index += 1;
  const key = `added-${index}`;
  return { rows: [...rows, { key, name, color, icon: "people", starters: [], on: true, note: null, added: true }], key };
}

/** A team the person added and never named goes away again. */
export function dropEmptyAdded(rows: readonly TeamRow[]): TeamRow[] {
  return rows.filter((row) => !(row.added && !row.name.trim()));
}

/** The problem with a row's name, counting other rows that are on. */
export function rowProblem(rows: readonly TeamRow[], row: TeamRow): string | null {
  const problem = teamNameProblem(row.name);
  if (problem) return problem;
  if (row.name.trim().toLowerCase() === "general") return "General is there already.";
  const same = rows.filter((other) => other.on && other.key !== row.key && other.name.trim().toLowerCase() === row.name.trim().toLowerCase());
  return same.length > 0 ? "Two teams can't share a name." : null;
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

export function teamsInput(rows: readonly TeamRow[]): TeamsInput {
  return {
    teams: teamsOn(rows)
      .slice(0, MAX_TEAMS)
      .map((row) => ({ name: row.name.trim(), color: row.color, icon: row.icon, starters: row.starters })),
  };
}

/** "Create 5 teams". */
export function createLabel(rows: readonly TeamRow[]): string {
  const count = teamsOn(rows).length;
  return count === 1 ? "Create 1 team folder" : `Create ${count} team folders`;
}

/** "Team folders for a software company", from the business type. */
export function teamsHeading(businessType: string): string {
  switch (businessType) {
    case "software":
      return "Team folders for a software company";
    case "agency":
      return "Team folders for an agency";
    case "ecommerce":
      return "Team folders for an online store";
    case "healthcare":
      return "Team folders for a healthcare company";
    case "services":
      return "Team folders for a professional services firm";
    case "nonprofit":
      return "Team folders for a nonprofit";
    case "education":
      return "Team folders for an education company";
    default:
      return "Team folders to start with";
  }
}

/** A starter's kind from its name: `incidents/` is a folder, the rest are files. */
export function starterKind(starter: string): "folder" | "file" {
  return starter.endsWith("/") ? "folder" : "file";
}

export const starterName = (starter: string) => starter.replace(/\/$/, "");
