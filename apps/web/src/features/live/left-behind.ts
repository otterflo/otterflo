/*
 * What somebody was writing in a page as it was deleted. It can't be a draft of the file's, which goes with
 * the file (../files/files-store.ts, `prune`); it waits here in case the page is brought back.
 */

export interface LeftBehind {
  text: string;
  baseVersion: number;
}

const left = new Map<string, LeftBehind>();

export function leaveBehind(nodeId: string, words: LeftBehind): void {
  left.set(nodeId, words);
}

/** Takes it out: it goes into the page once. */
export function takeLeftBehind(nodeId: string): LeftBehind | null {
  const words = left.get(nodeId) ?? null;
  left.delete(nodeId);
  return words;
}
