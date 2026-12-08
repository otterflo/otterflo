import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { decodeJwtClaims } from "@/lib/storage/token-manager";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { isPrivateRootId } from "./my-files";

/** The workspace's teams by their folder (share root), and the folders in team order. */
export function useTeamsByRoot(): { byRoot: ReadonlyMap<string, Team>; order: readonly string[] } {
  const { workspace } = useActiveWorkspace();
  const { data } = useQuery(teamsQuery(workspace.id));
  return useMemo(() => {
    const teams = data ?? [];
    // General first, then the API's order (oldest first).
    const sorted = [...teams].sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
    return {
      byRoot: new Map(sorted.map((team) => [team.rootId, team])),
      order: sorted.map((team) => team.rootId),
    };
  }, [data]);
}

type RootActions = Record<string, string[]>;
/** An item of someone's private root shared with the person (the token's `items` claim). */
type ItemGrant = { node: string; root: string; actions: string[] };
interface Grants {
  roots: RootActions;
  items: ItemGrant[];
}

function grantsFromToken(token: string | undefined): Grants | null {
  if (!token) return null;
  const claims = decodeJwtClaims(token);
  const roots = claims?.roots;
  if (!roots || typeof roots !== "object" || Array.isArray(roots)) return null;
  const items = Array.isArray(claims?.items) ? (claims.items as unknown[]).filter(isItemGrant) : [];
  return { roots: roots as RootActions, items };
}

const isItemGrant = (value: unknown): value is ItemGrant =>
  typeof value === "object" && value !== null && typeof (value as ItemGrant).node === "string" && typeof (value as ItemGrant).root === "string" && Array.isArray((value as ItemGrant).actions);

/**
 * Whether the person may change something in a share root, from their storage token's grants
 * (contracts/access-token.md): a root they hold (`*` reaches every team folder, never someone's
 * private root), or, in someone else's private root, an item shared with them to edit that is
 * `nodeId` or holds it. `parentOf` walks up from `nodeId`. Plain, so the tests need no token.
 */
export function canWriteWith(grants: Grants | null, rootId: string, nodeId?: string | null, parentOf?: (id: string) => string | null): boolean {
  if (!grants) return true;
  const own = grants.roots[rootId];
  if (own) return own.includes("write");
  if (!isPrivateRootId(rootId)) {
    const every = grants.roots["*"];
    return !every || every.includes("write");
  }
  const shared = grants.items.filter((item) => item.root === rootId && item.actions.includes("write"));
  if (!nodeId || !parentOf) return shared.length > 0;
  for (let id: string | null = nodeId; id; id = parentOf(id)) if (shared.some((item) => item.node === id)) return true;
  return false;
}

/**
 * Whether the person may change a team folder, from the `roots` claim of their storage token
 * (contracts/access-token.md), or an item shared with them (the `items` claim): pass the node for
 * the item's own level. Read-only folders show a lock.
 */
export function useCanWrite(): (rootId: string, nodeId?: string | null) => boolean {
  const session = useWorkspaceStorage();
  const [grants, setGrants] = useState<Grants | null>(() => grantsFromToken(session?.tokens.current?.token));

  useEffect(() => {
    if (!session) return;
    setGrants(grantsFromToken(session.tokens.current?.token));
    return session.tokens.subscribe((credentials) => setGrants(grantsFromToken(credentials?.token)));
  }, [session]);

  return useCallback(
    (rootId: string, nodeId?: string | null) =>
      canWriteWith(grants, rootId, nodeId, (id) => session?.tree.getState().nodes.get(id)?.parentId ?? null),
    [grants, session],
  );
}
