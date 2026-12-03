import { designDisplayName } from "@otterflo/design";
import { nameProblem, nextFreeName } from "@/lib/tree/names";

/*
 * The New design dialog's name field (W111). A design is a plain folder marked by its design.json
 * (contracts/design.md, "Marked by design.json"), so the folder is named exactly as typed: no
 * ending is added or shown.
 */

/** The folder's name for what was typed: trimmed, or "" when nothing is left. */
export function designName(typed: string): string {
  return typed.trim();
}

/**
 * The name a template suggests in a folder: the template's id (`social-posts`), then
 * `social-posts 2`, `social-posts 3`… until it is free there.
 */
export function suggestedDesignName(templateId: string, isTaken: (name: string) => boolean): string {
  return nextFreeName(designName(templateId) || "design", isTaken);
}

/** Why the typed name can't be used, in a sentence, or null when it can. */
export function designNameProblem(typed: string, isTaken: (name: string) => boolean): string | null {
  const name = designName(typed);
  if (!name) return "Enter a name.";
  const problem = nameProblem(name);
  if (problem) return problem;
  if (isTaken(name)) return `Something named “${name}” is already here.`;
  return null;
}

/** A design's name as people read it, without a legacy `.design` ending ("social-posts.design" → "social-posts"). */
export const designStem = designDisplayName;
