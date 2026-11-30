import { nameProblem, nextFreeName } from "@/lib/tree/names";

/*
 * The New design dialog's name field (W111): the person types the stem and the field keeps
 * `.design` after it (contracts/design.md, "Making a design": the API adds `.design` when it is
 * missing, so the name they see is the name they get).
 */

export const DESIGN_EXTENSION = ".design";

const EXTENSION = /\.design$/i;

/** Whether a name is a design folder's: it ends in `.design`, in any case. */
export function isDesignName(name: string): boolean {
  return EXTENSION.test(name.trim());
}

/** What the field shows: the name without `.design` ("social-posts.design" → "social-posts"). */
export function designStem(name: string): string {
  return name.trim().replace(EXTENSION, "").trimEnd();
}

/** The folder's name for what was typed: `<stem>.design`, or "" when nothing is left. */
export function designName(typed: string): string {
  const stem = designStem(typed);
  return stem ? `${stem}${DESIGN_EXTENSION}` : "";
}

/**
 * The name a template suggests in a folder: the template's id (`social-posts.design`), then
 * `social-posts 2.design`, `social-posts 3.design`… until it is free there.
 */
export function suggestedDesignName(templateId: string, isTaken: (name: string) => boolean): string {
  const stem = designStem(templateId) || "design";
  return nextFreeName(`${stem}${DESIGN_EXTENSION}`, isTaken);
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
