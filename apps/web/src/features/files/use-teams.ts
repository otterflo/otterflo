import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { teamsQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { decodeJwtClaims } from "@/lib/storage/token-manager";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";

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

function rootsFromToken(token: string | undefined): RootActions | null {
  if (!token) return null;
  const roots = decodeJwtClaims(token)?.roots;
  return roots && typeof roots === "object" && !Array.isArray(roots) ? (roots as RootActions) : null;
}

/**
 * Whether the person may change a team folder, from the `roots` claim of their storage token
 * (contracts/access-token.md). Read-only folders show a lock.
 */
export function useCanWrite(): (rootId: string) => boolean {
  const session = useWorkspaceStorage();
  const [roots, setRoots] = useState<RootActions | null>(() => rootsFromToken(session?.tokens.current?.token));

  useEffect(() => {
    if (!session) return;
    setRoots(rootsFromToken(session.tokens.current?.token));
    return session.tokens.subscribe((credentials) => setRoots(rootsFromToken(credentials?.token)));
  }, [session]);

  return useCallback(
    (rootId: string) => {
      if (!roots) return true;
      const actions = roots["*"] ?? roots[rootId];
      return !actions || actions.includes("write");
    },
    [roots],
  );
}
