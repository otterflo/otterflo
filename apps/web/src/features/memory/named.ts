import { useRouterState } from "@tanstack/react-router";
import type { MemoryPart } from "./types";

/*
 * A memory has an address, `/guide#memory-<id>`: a chat's "Remembered" line, a search result and a
 * copied link lead to it. The Guide opens the team folder it is in, its list opens as far as that row,
 * and the row lights up for a moment.
 */

const NAMED = /^#?memory-(.+)$/;

/** The memory a hash names. */
export const namedIn = (hash: string): string | null => NAMED.exec(hash)?.[1] ?? null;

/** The memory the address names. */
export function useNamedMemory(): string | null {
  return useRouterState({ select: ({ location }) => namedIn(location.hash) });
}

/** The file a memory is in, among the ones this person can open. */
export function partOf(parts: readonly MemoryPart[] | undefined, id: string | null): MemoryPart | null {
  if (!id) return null;
  return parts?.find(({ facts, past }) => [...facts, ...past].some((memory) => memory.id === id)) ?? null;
}
