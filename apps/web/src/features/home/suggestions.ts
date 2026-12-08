import { firstName } from "@/lib/storage/authors";

/*
 * The three suggestions under the ask box (3QSS-0, 3SGX-0): fixed sentences over the person's
 * recent work and their teamspaces, worked out here with no model call. Each suggestion carries
 * its scope: a teamspace's suggestion asks in that teamspace. Plain functions, so each case is
 * tested.
 */

export interface SuggestionScope {
  teamId: string;
  name: string;
  /** The teamspace's folder, attached to scope the chat. */
  rootId: string;
}

export interface AskSuggestion {
  text: string;
  /** Null: the whole workspace. */
  scope: SuggestionScope | null;
}

export interface SuggestionInput {
  /** The person's teamspaces, most active first. */
  teams: readonly SuggestionScope[];
  /** Newest first: comments others left on files the person can open, with the file's title. */
  comments: ReadonlyArray<{ author: string; title: string; rootId: string }>;
  /** Newest first: documents the person worked on or an agent changed for them. */
  documents: ReadonlyArray<{ title: string; rootId: string }>;
  /** Projects in the person's teamspaces, most recently active first. */
  projects: ReadonlyArray<{ name: string; rootId: string }>;
}

const MAX = 3;

function pick(candidates: readonly AskSuggestion[], max = MAX): AskSuggestion[] {
  const seen = new Set<string>();
  const out: AskSuggestion[] = [];
  for (const candidate of candidates) {
    const key = candidate.text.toLowerCase();
    if (!candidate.text || seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
    if (out.length === max) break;
  }
  return out;
}

/** Clips a title so a chip stays one line. */
export function clip(text: string, max = 36): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Home's suggestions: the busiest teamspace's week, someone's comments, a document to pick up again. */
export function homeSuggestions(input: SuggestionInput): AskSuggestion[] {
  const teamOf = (rootId: string) => input.teams.find((team) => team.rootId === rootId) ?? null;
  const candidates: AskSuggestion[] = [];
  const busiest = input.teams[0];
  if (busiest) candidates.push({ text: `Summarize the week for ${busiest.name}`, scope: busiest });
  const comment = input.comments[0];
  if (comment) candidates.push({ text: `Turn ${firstName(comment.author)}'s comments into to-dos`, scope: teamOf(comment.rootId) });
  const document = input.documents[0];
  if (document) candidates.push({ text: `Pick up where I left off in ${clip(document.title)}`, scope: teamOf(document.rootId) });
  const project = input.projects[0];
  if (project) candidates.push({ text: `Write a status update for ${clip(project.name)}`, scope: teamOf(project.rootId) });
  candidates.push(
    { text: "Summarize what changed since I was here", scope: null },
    { text: "Plan my week from what's waiting on me", scope: null },
    { text: "Draft a note to the team about this week", scope: null },
  );
  return pick(candidates);
}

/** A teamspace's suggestions: its week, a project's status, someone's comments, what waits on people. */
export function teamSuggestions(team: SuggestionScope, input: Omit<SuggestionInput, "teams">): AskSuggestion[] {
  const mine = <T extends { rootId: string }>(items: readonly T[]) => items.filter((item) => item.rootId === team.rootId);
  const candidates: AskSuggestion[] = [{ text: `Summarize this week's work in ${team.name}`, scope: team }];
  const project = mine(input.projects)[0];
  if (project) candidates.push({ text: `Write a status update for ${clip(project.name)}`, scope: team });
  const comment = mine(input.comments)[0];
  if (comment) candidates.push({ text: `Turn ${firstName(comment.author)}'s comments into to-dos`, scope: team });
  const document = mine(input.documents)[0];
  if (document) candidates.push({ text: `Pick up where I left off in ${clip(document.title)}`, scope: team });
  candidates.push(
    { text: `List what's waiting on people in ${team.name}`, scope: team },
    { text: `Tidy up ${team.name}'s folders`, scope: team },
  );
  return pick(candidates);
}
