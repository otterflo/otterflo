import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";

/*
 * Favorites (contracts/side-panel.md, "Favorites"): what the person starred, in their own order.
 * A file, a folder, a project, a task or a design is a `node`; chats and routines have their own
 * kinds. The API leaves out what the person can no longer open.
 */

export type FavoriteKind = "node" | "chat" | "routine";

export interface FavoriteRef {
  kind: FavoriteKind;
  id: string;
}

export interface Favorite extends FavoriteRef {
  name: string;
  node: { rootId: string; path: string; nodeKind: "file" | "folder"; mediaType: string | null } | null;
  teamspace: { teamId: string; name: string; color: string; icon: string } | null;
  private: boolean;
  starredAt: string;
}

const path = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}/favorites`;
const itemPath = (workspaceId: string, ref: FavoriteRef) =>
  `${path(workspaceId)}/${encodeURIComponent(ref.kind)}/${encodeURIComponent(ref.id)}`;

export const favoritesKeys = {
  list: (workspaceId: string) => ["workspaces", workspaceId, "favorites"] as const,
};

export const favoritesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: favoritesKeys.list(workspaceId),
    queryFn: async () => (await api.request<{ items: Favorite[] }>("GET", path(workspaceId))).items,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

export const sameRef = (a: FavoriteRef, b: FavoriteRef): boolean => a.kind === b.kind && a.id === b.id;

/** The list with `ref` moved in front of `before` (`null`: last), as the API will answer. */
export function movedBefore<T extends FavoriteRef>(items: readonly T[], ref: FavoriteRef, before: FavoriteRef | null): T[] {
  const item = items.find((other) => sameRef(other, ref));
  if (!item || (before && sameRef(ref, before))) return [...items];
  const rest = items.filter((other) => !sameRef(other, ref));
  const index = before ? rest.findIndex((other) => sameRef(other, before)) : -1;
  if (index < 0) rest.push(item);
  else rest.splice(index, 0, item);
  return rest;
}

/** The person's favorites, and whether something is one. */
export function useFavorites(workspaceId: string) {
  const query = useQuery(favoritesQuery(workspaceId));
  const items = query.data ?? [];
  const isFavorite = useCallback((ref: FavoriteRef) => items.some((item) => sameRef(item, ref)), [items]);
  return { items, isFavorite, loaded: query.isSuccess };
}

/** Star, unstar and move, each optimistic: the side panel changes at once and goes back if the API says no. */
export function useFavoriteActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const key = favoritesKeys.list(workspaceId);

  const optimistic = async (update: (items: Favorite[]) => Favorite[]) => {
    await queryClient.cancelQueries({ queryKey: key });
    const before = queryClient.getQueryData<Favorite[]>(key);
    queryClient.setQueryData<Favorite[]>(key, update(before ?? []));
    return before;
  };
  const rollback = (before: Favorite[] | undefined) => queryClient.setQueryData(key, before);

  const star = useMutation({
    mutationFn: (item: FavoriteRef & { name: string }) => api.request<Favorite>("POST", path(workspaceId), { kind: item.kind, id: item.id }),
    onMutate: (item) =>
      optimistic((items) =>
        items.some((other) => sameRef(other, item))
          ? items
          : [...items, { kind: item.kind, id: item.id, name: item.name, node: null, teamspace: null, private: false, starredAt: new Date().toISOString() }],
      ),
    onSuccess: (favorite) => queryClient.setQueryData<Favorite[]>(key, (items) => (items ?? []).map((item) => (sameRef(item, favorite) ? favorite : item))),
    onError: (error, _item, before) => {
      rollback(before);
      toast.error(isApiError(error, "invalid") || isApiError(error, "not_found") ? error.message : "Couldn't add it to Favorites.");
    },
  });

  const unstar = useMutation({
    mutationFn: (ref: FavoriteRef) => api.request<void>("DELETE", itemPath(workspaceId, ref)),
    onMutate: (ref) => optimistic((items) => items.filter((item) => !sameRef(item, ref))),
    onError: (_error, _ref, before) => {
      rollback(before);
      toast.error("Couldn't remove it from Favorites.");
    },
  });

  const move = useMutation({
    mutationFn: ({ ref, before }: { ref: FavoriteRef; before: FavoriteRef | null }) =>
      api.request<{ items: Favorite[] }>("POST", `${itemPath(workspaceId, ref)}/move`, { before: before ? { kind: before.kind, id: before.id } : null }),
    onMutate: ({ ref, before }) => optimistic((items) => movedBefore(items, ref, before)),
    onSuccess: (answer) => queryClient.setQueryData(key, answer.items),
    onError: (_error, _move, before) => {
      rollback(before);
      toast.error("Couldn't move the favorite.");
    },
  });

  return {
    star: (item: FavoriteRef & { name: string }) => star.mutate(item),
    unstar: (ref: FavoriteRef) => unstar.mutate(ref),
    move: (ref: FavoriteRef, before: FavoriteRef | null) => move.mutate({ ref, before }),
    toggle: (item: FavoriteRef & { name: string }, starred: boolean) => (starred ? unstar.mutate(item) : star.mutate(item)),
  };
}
