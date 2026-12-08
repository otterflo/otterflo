/**
 * Sharing a private item with people (contracts/person-shares.md): an owner's shares of items in
 * their Private (My files), and what others shared with the signed-in person, "Shared with you".
 * The person's session storage token names those items (`items`); this module keeps the tree in
 * step when the set changes, since the change feed doesn't carry them.
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api } from "@/lib/api";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";

export type ShareLevel = "view" | "edit";

export interface SharePerson {
  shareId: string;
  userId: string;
  name: string;
  image: string | null;
  level: ShareLevel;
  sharedAt: string;
}

/** One item of the person's own, with who it is shared with. */
export interface SharedByMe {
  nodeId: string;
  people: SharePerson[];
}

/** One item others shared with the person. */
export interface SharedWithMe {
  shareId: string;
  nodeId: string;
  rootId: string;
  kind: "file" | "folder";
  name: string;
  mediaType: string | null;
  /** Its name for this person, unique among theirs: "Offsite plan (Sam Taylor).md" on a clash. */
  as: string;
  /** `/Shared with you/<as>`. */
  path: string;
  level: ShareLevel;
  sharedBy: { userId: string; name: string; image: string | null };
  sharedAt: string;
}

/** What a request needs: the app's client by default, a fake in tests. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export function createSharesApi(request: Requester) {
  return {
    mine: async (workspaceId: string) => (await request<{ items: SharedByMe[] }>("GET", `${ws(workspaceId)}/shares`)).items,
    put: (workspaceId: string, input: { nodeId: string; userId: string; level: ShareLevel }) => request<unknown>("PUT", `${ws(workspaceId)}/shares`, input),
    remove: (workspaceId: string, shareId: string) => request<void>("DELETE", `${ws(workspaceId)}/shares/${encodeURIComponent(shareId)}`),
    stop: (workspaceId: string, nodeId: string) => request<{ removed: number }>("DELETE", `${ws(workspaceId)}/shares?nodeId=${encodeURIComponent(nodeId)}`),
    withMe: async (workspaceId: string) => (await request<{ items: SharedWithMe[] }>("GET", `${ws(workspaceId)}/shared-with-me`)).items,
  };
}

export const sharesApi = createSharesApi((method, path, body) => api.request(method, path, body));

export const shareKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "person-shares"] as const,
  mine: (workspaceId: string) => ["workspaces", workspaceId, "person-shares", "mine"] as const,
  withMe: (workspaceId: string) => ["workspaces", workspaceId, "person-shares", "with-me"] as const,
};

/** How often Shared with you is read again while the app is open: the feed doesn't carry shared items. */
export const SHARED_POLL_MS = 2 * 60_000;

export const sharedByMeQuery = (workspaceId: string) =>
  queryOptions({ queryKey: shareKeys.mine(workspaceId), queryFn: () => sharesApi.mine(workspaceId), staleTime: 30_000 });

export const sharedWithMeQuery = (workspaceId: string) =>
  queryOptions({ queryKey: shareKeys.withMe(workspaceId), queryFn: () => sharesApi.withMe(workspaceId), staleTime: 30_000, refetchInterval: SHARED_POLL_MS });

/** The people an item of the person's is shared with, by node id. */
export function sharedPeopleByNode(items: readonly SharedByMe[] | undefined): Map<string, SharePerson[]> {
  return new Map((items ?? []).map((item) => [item.nodeId, item.people]));
}

/** "Shared with Sam Taylor", "… and Dana Brooks", "… and 2 others": a shared row's hover. */
export function sharedWithText(people: ReadonlyArray<Pick<SharePerson, "name">>): string {
  if (!people.length) return "";
  if (people.length === 1) return `Shared with ${people[0]!.name}`;
  if (people.length === 2) return `Shared with ${people[0]!.name} and ${people[1]!.name}`;
  return `Shared with ${people[0]!.name} and ${people.length - 1} others`;
}

/** "Shared by Sam Taylor · can edit". */
export function sharedByText(item: Pick<SharedWithMe, "sharedBy" | "level">): string {
  return `Shared by ${item.sharedBy.name} · ${item.level === "edit" ? "can edit" : "can view"}`;
}

/** A stable key of the item set, to tell when it changed. */
export function itemSetKey(items: readonly Pick<SharedWithMe, "nodeId" | "level" | "as">[] | undefined): string {
  return (items ?? [])
    .map((item) => `${item.nodeId}:${item.level}:${item.as}`)
    .sort()
    .join("|");
}

/**
 * Keeps the tree in step with Shared with you: when the set of items (or a level, or a name)
 * changes, a new token and the whole tree; otherwise, what changed since the cursor at each poll.
 */
export function useSharedWithMeSync(workspaceId: string) {
  const session = useWorkspaceStorage();
  const shared = useQuery(sharedWithMeQuery(workspaceId));
  const last = useRef<string | null>(null);
  const key = shared.data ? itemSetKey(shared.data) : null;
  useEffect(() => {
    if (!session || key === null) return;
    const previous = last.current;
    last.current = key;
    if (previous === null) return;
    if (previous !== key) {
      session.tokens.invalidate();
      void session.sync.refresh(null).catch(() => undefined);
    } else {
      void session.sync.refresh().catch(() => undefined);
    }
  }, [session, key, shared.dataUpdatedAt]);
  return shared;
}

/** Share, change a level, revoke, leave, stop sharing: each reads the lists again. */
export function useShareChanges(workspaceId: string) {
  const queryClient = useQueryClient();
  const session = useWorkspaceStorage();
  const settle = () => {
    void queryClient.invalidateQueries({ queryKey: shareKeys.all(workspaceId) });
    // The person's own token changes only when they leave one: ask for a new one now.
    session?.tokens.invalidate();
  };
  return {
    put: useMutation({ mutationFn: (input: { nodeId: string; userId: string; level: ShareLevel }) => sharesApi.put(workspaceId, input), onSettled: settle }),
    remove: useMutation({ mutationFn: (shareId: string) => sharesApi.remove(workspaceId, shareId), onSettled: settle }),
    stop: useMutation({ mutationFn: (nodeId: string) => sharesApi.stop(workspaceId, nodeId), onSettled: settle }),
  };
}

/**
 * The people a move ends sharing with: everyone `node`, or anything inside it, is shared with,
 * once each. `isInside(itemId)` says whether a shared item is the node or inside it.
 */
export function peopleLosingShare(items: readonly SharedByMe[] | undefined, isInside: (itemId: string) => boolean): SharePerson[] {
  const people = new Map<string, SharePerson>();
  for (const item of items ?? []) {
    if (!isInside(item.nodeId)) continue;
    for (const person of item.people) if (!people.has(person.userId)) people.set(person.userId, person);
  }
  return [...people.values()];
}
