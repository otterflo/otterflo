import { firstName } from "@/lib/storage/authors";

/*
 * The three suggestions under the ask box of a team folder's page: fixed sentences over the work in
 * it, worked out here with no model call. Each suggestion carries its scope: it asks in that team
 * folder. Plain functions, so each case is tested.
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

/** A teamspace's suggestions: its week, a project's status, someone's comments, what waits on people. */
export function teamSuggestions(team: SuggestionScope, input: SuggestionInput): AskSuggestion[] {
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
