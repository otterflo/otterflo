/*
 * Live data through the product API (contracts/design.md, "Live data"):
 * `POST /v1/workspaces/:id/designs/:nodeId/data` runs each binding's query as the caller (or as
 * the stricter of the caller and `viewAs`) and answers its rows, masked where they are masked.
 */
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, useSyncExternalStore } from "react";
import type { Binding } from "@otterflo/design";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { bindingsSignature, mergeResults, type DataResponse } from "./results";

interface DataRequest {
  bindings?: string[];
  refresh?: boolean;
  viewAs?: string;
}

const dataPath = (workspaceId: string, nodeId: string) =>
  `/v1/workspaces/${encodeURIComponent(workspaceId)}/designs/${encodeURIComponent(nodeId)}/data`;

export const dataKeys = {
  design: (workspaceId: string, nodeId: string) => ["workspaces", workspaceId, "designs", nodeId, "data"] as const,
  results: (workspaceId: string, nodeId: string, viewAs: string | null, signature: string) =>
    [...dataKeys.design(workspaceId, nodeId), viewAs ?? "me", signature] as const,
};

export function fetchDesignData(workspaceId: string, nodeId: string, request: DataRequest): Promise<DataResponse> {
  return api.request<DataResponse>("POST", dataPath(workspaceId, nodeId), request);
}

export const designDataQuery = (workspaceId: string, nodeId: string, bindings: Record<string, Binding>, viewAs: string | null) => {
  const ids = Object.keys(bindings);
  const scheduled = ids.some((id) => (bindings[id]!.refresh ?? "manual") !== "manual");
  return queryOptions({
    queryKey: dataKeys.results(workspaceId, nodeId, viewAs, bindingsSignature(bindings)),
    queryFn: () => fetchDesignData(workspaceId, nodeId, { bindings: ids, ...(viewAs ? { viewAs } : {}) }),
    enabled: ids.length > 0,
    staleTime: 60_000,
    // A binding just made is asked for before design.json's autosave lands ("no binding …"), so an
    // answer with errors asks again a few times, 2 s apart. Otherwise the API keeps results until
    // each binding's interval passes, and asking now and then picks up new ones.
    refetchInterval: (query) =>
      query.state.data?.results.some((result) => result.status === "error") && query.state.dataUpdateCount < 4
        ? 2_000
        : scheduled
          ? 5 * 60_000
          : false,
    retry: (count, error) => count < 2 && !(isApiError(error) && error.status < 500),
  });
};

// Who the person is previewing as, per design. Shared by the inspector, the bar and the canvas.

export interface ViewAs {
  userId: string;
  name: string;
}

const viewAsByDesign = new Map<string, ViewAs | null>();
const viewAsListeners = new Set<() => void>();

export function setViewAs(nodeId: string, viewAs: ViewAs | null): void {
  viewAsByDesign.set(nodeId, viewAs);
  for (const listener of [...viewAsListeners]) listener();
}

function subscribeViewAs(listener: () => void): () => void {
  viewAsListeners.add(listener);
  return () => viewAsListeners.delete(listener);
}

/** Preview as (owners and admins only, contracts/design.md "Preview as"). Null: as themselves. */
export function useViewAs(nodeId: string): ViewAs | null {
  const { workspace } = useActiveWorkspace();
  const value = useSyncExternalStore(subscribeViewAs, () => viewAsByDesign.get(nodeId) ?? null);
  return workspace.role === "owner" || workspace.role === "admin" ? value : null;
}

/** The design's live values for the person looking (or the person they preview as). */
export function useDesignData(nodeId: string, bindings: Record<string, Binding>) {
  const { workspace } = useActiveWorkspace();
  const viewAs = useViewAs(nodeId);
  return useQuery(designDataQuery(workspace.id, nodeId, bindings, viewAs?.userId ?? null));
}

/** Runs bindings again now (all of them, or some), and puts the answers in the cache. */
export function useRefreshData(nodeId: string, bindings: Record<string, Binding>) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const viewAs = useViewAs(nodeId);
  const [pending, setPending] = useState(false);
  const refresh = useCallback(
    async (only?: string[]) => {
      const ids = only ?? Object.keys(bindings);
      if (ids.length === 0) return;
      setPending(true);
      try {
        const answer = await fetchDesignData(workspace.id, nodeId, { bindings: ids, refresh: true, ...(viewAs ? { viewAs: viewAs.userId } : {}) });
        const key = dataKeys.results(workspace.id, nodeId, viewAs?.userId ?? null, bindingsSignature(bindings));
        queryClient.setQueryData<DataResponse>(key, (previous) => mergeResults(previous, answer));
      } catch (error) {
        toast.error("Couldn't refresh the data", { description: isApiError(error) ? error.message : "Try again shortly." });
      } finally {
        setPending(false);
      }
    },
    [bindings, nodeId, queryClient, viewAs, workspace.id],
  );
  return { refresh, pending };
}
