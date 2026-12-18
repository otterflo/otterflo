import type { TurnUndo, UndoMode } from "./types";

/*
 * What G1 and G2 say about Undo this turn (contracts/git-changes.md, "States and words").
 */

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "");

/** The state line of an undo. */
export function undoLine(undo: Pick<TurnUndo, "mode" | "state" | "sha" | "conflictFiles" | "message">): string {
  switch (undo.state) {
    case "pending":
      return undo.mode === "revert" ? "Undoing…" : "Undone · dropped before the push";
    case "done":
      return undo.mode === "revert" ? `Undone · reverted in ${short(undo.sha)}` : "Undone · dropped before the push";
    case "conflict": {
      const files = undo.conflictFiles;
      const named = files.length === 0 ? "its files" : files.length === 1 ? files[0] : `${files[0]} and ${files.length - 1} more`;
      return `Couldn't undo: later changes touched the same lines in ${named}.`;
    }
    case "failed":
      return undo.message || "Otterflo couldn't undo this now. Try again in a minute.";
    case "moot":
      return "Undone · these changes were never pushed";
  }
}

/** An undo that took the turn away (or is taking it): its files show gray. */
export function undone(undo: Pick<TurnUndo, "state" | "mode"> | null | undefined): boolean {
  if (!undo) return false;
  return undo.state === "done" || undo.state === "moot" || (undo.state === "pending" && undo.mode === "drop");
}

/** The confirmation's question and what it does. */
export function undoQuestion(input: { repo: string; branch: string; mode: UndoMode; files: number }): { title: string; description: string } {
  const files = `${input.files.toLocaleString("en-US")} ${input.files === 1 ? "file" : "files"}`;
  return {
    title: `Undo this turn in ${input.repo}?`,
    description:
      input.mode === "revert"
        ? `Adds a commit to ${input.branch} that reverses this turn's ${files}. Nothing else changes.`
        : `Drops this turn's changes to ${files}. They were never pushed.`,
  };
}

/** "Only Alex Morgan can undo their run's changes." */
export function onlyPersonCanUndo(name: string): string {
  return `Only ${name} can undo their run's changes.`;
}
