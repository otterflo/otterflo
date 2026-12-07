/*
 * The otter words (approved 2026-12-06). Where a run at work has nothing more exact to say than
 * "Working", it says an otter word instead: "Paddling" on the chat's live line before its first
 * step, "Paddling for 42s · $0.04" in the run's header. One word per run, picked from its id, so
 * everyone watching sees the same word and it never changes between renders or reloads. Labels
 * that say more stay as they are: "Thinking", a step's name, "Waiting for you", "Needs you",
 * "Worked for 1m 12s". Screen readers hear "Working", never the word (./working-word.tsx).
 */

/** The words, in the approved order. */
export const WORKING_WORDS = [
  "Paddling",
  "Floating",
  "Diving",
  "Foraging",
  "Grooming",
  "Fluffing",
  "Cracking shells",
  "Juggling pebbles",
  "Holding hands",
  "Kelp-wrapping",
  "Sliding",
  "Porpoising",
  "Tumbling",
  "Romping",
  "Sculling",
  "Rock-tapping",
  "Clamming",
  "Whisker-twitching",
  "Chirping",
  "Belly-floating",
  "Twirling",
  "Stashing a rock",
  "Holting",
  "Flowing",
  "Rippling",
  "Eddying",
  "Riding the current",
  "Going with the flow",
  "Making waves",
  "Splashing",
  "Skimming",
  "Bubbling",
] as const;

/** What screen readers hear where the word shows. */
export const WORKING_SPOKEN = "Working";

/** A label with the run's word in it: what people see, and what screen readers hear instead. */
export interface WorkingText {
  /** "Paddling for 42s · $0.04". */
  text: string;
  /** "Working for 42s · $0.04". */
  spoken: string;
}

/** The run's word, the same for everyone on every render and reload. Plain "Working" for a run with no id yet. */
export function workingWord(runId: string | null | undefined): string {
  return runId ? WORKING_WORDS[wordIndex(runId)]! : WORKING_SPOKEN;
}

/** The run's word and what follows it in its label (" for 42s", or "…" where the label had one), and the same for screen readers. */
export function workingText(runId: string | null | undefined, rest = ""): WorkingText {
  return { text: `${workingWord(runId)}${rest}`, spoken: `${WORKING_SPOKEN}${rest}` };
}

/**
 * Which word a run gets: FNV-1a over its id, mixed so that every character moves every bit, then
 * taken modulo the list. A hash rather than a random pick, so every screen agrees with nothing saved.
 */
function wordIndex(runId: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < runId.length; index++) {
    hash ^= runId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) % WORKING_WORDS.length;
}
