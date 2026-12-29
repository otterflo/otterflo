import { useCallback } from "react";
import { isStringArray } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import { useStoredPick } from "./stored-picks";

/*
 * The model picker's favorites (./model-picker.tsx): rows a person keeps at the top of the list,
 * under Auto, by their row keys (./model-list.ts, `rowKey`). Kept per person and workspace on
 * this device, as the composer's other picks are. A favorite whose model or agent is gone stays
 * stored and simply doesn't show, so it comes back with its model.
 */

/** At most this many; adding one more lets go of the oldest. */
export const MAX_FAVORITES = 12;

export function isFavorite(favorites: readonly string[], key: string): boolean {
  return favorites.includes(key);
}

/** Adds the row at the end (the newest last), or takes it out. */
export function withFavorite(favorites: readonly string[], key: string, on: boolean): string[] {
  const rest = favorites.filter((item) => item !== key);
  return on ? [...rest, key].slice(-MAX_FAVORITES) : rest;
}

export function toggleFavorite(favorites: readonly string[], key: string): string[] {
  return withFavorite(favorites, key, !isFavorite(favorites, key));
}

export function useModelFavorites(workspaceId: string): { favorites: string[]; toggle: (key: string) => void } {
  const [favorites, setFavorites] = useStoredPick<string[]>(personKey(`otterflo.chats.favoriteModels.${workspaceId}`), [], isStringArray);
  const toggle = useCallback((key: string) => setFavorites((previous) => toggleFavorite(previous, key)), [setFavorites]);
  return { favorites, toggle };
}
