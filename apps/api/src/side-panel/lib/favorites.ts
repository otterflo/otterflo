import { invalid } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { rankBetween } from '../../tasks/lib/rank.js';

/*
 * Favorites (contracts/side-panel.md, "Favorites"): what can be starred, and their order. Order is
 * a fractional rank (tasks/lib/rank.ts, as task boards use), so a move changes one row.
 * Framework-free.
 */

/** `node`: a file, a folder, a project, a task or a design, by its storage node id. */
export type FavoriteKind = 'node' | 'chat' | 'routine';
export const FAVORITE_KINDS: readonly FavoriteKind[] = ['node', 'chat', 'routine'];

/** Favorites per person per workspace, at most. */
export const FAVORITES_MAX = 200;
export const FAVORITES_FULL_MESSAGE = `You have ${FAVORITES_MAX} favorites. Remove one to add another.`;

export interface FavoriteRef {
  kind: FavoriteKind;
  id: string;
}

export const isFavoriteKind = (value: unknown): value is FavoriteKind => FAVORITE_KINDS.includes(value as FavoriteKind);

/** A `{ kind, id }` from a body or a path: `400 invalid` when the kind isn't one or the id isn't a UUID. */
export function parseFavoriteRef(kind: unknown, id: unknown, where = ''): FavoriteRef {
  const at = where ? `${where}.` : '';
  if (!isFavoriteKind(kind)) throw invalid(`${at}kind must be one of ${FAVORITE_KINDS.join(', ')}.`);
  if (!isUuid(id)) throw invalid(`${at}id must be a UUID.`);
  return { kind, id: id.toLowerCase() };
}

export const sameRef = (a: FavoriteRef, b: FavoriteRef) => a.kind === b.kind && a.id.toLowerCase() === b.id.toLowerCase();

/** The rank for a new favorite: after the last one. */
export function rankAtEnd(lastRank: string | null): string {
  return rankBetween(lastRank, null);
}

/**
 * The rank that puts `moving` just before `before` (or at the end when `before` is null), given
 * the list in order. Null when it is already there. `moving` and `before` must be in the list.
 */
export function rankForMove<T extends FavoriteRef & { rank: string }>(items: readonly T[], moving: FavoriteRef, before: FavoriteRef | null): string | null {
  const rest = items.filter((item) => !sameRef(item, moving));
  if (before && sameRef(moving, before)) return null;
  const at = before ? rest.findIndex((item) => sameRef(item, before)) : rest.length;
  if (at < 0) throw new Error('before is not in the list.');
  const index = items.findIndex((item) => sameRef(item, moving));
  // Already just before it (or already last).
  const next = items[index + 1];
  if (before ? next !== undefined && sameRef(next, before) : index === items.length - 1) return null;
  const previous = rest[at - 1]?.rank ?? null;
  const following = rest[at]?.rank ?? null;
  return rankBetween(previous, following);
}
