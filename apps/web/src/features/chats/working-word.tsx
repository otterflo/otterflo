import type { ReactNode } from "react";
import { WORKING_SPOKEN, workingWord } from "./working-words";

/*
 * The run's otter word on screen (./working-words.ts): people see the word, and screen readers hear
 * "Working" in its place, from text hidden from sight.
 */

/** Words people see that screen readers hear as `spoken`: the words are hidden from them, and `spoken` from sight. Without `spoken`, plain words. */
export function SpokenAs({ spoken, children }: { spoken?: string | null; children: ReactNode }) {
  if (!spoken || spoken === children) return <>{children}</>;
  return (
    <>
      <span aria-hidden>{children}</span>
      <span className="sr-only">{spoken}</span>
    </>
  );
}

/** The run's otter word, where it would say "Working". */
export function WorkingWord({ runId }: { runId: string | null | undefined }) {
  return <SpokenAs spoken={WORKING_SPOKEN}>{workingWord(runId)}</SpokenAs>;
}
