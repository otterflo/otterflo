/*
 * Agent instructions through the product API (contracts/agents-anywhere.md, "Instructions").
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { InstructionLayer, InstructionLayers, InstructionsRequest, InstructionVersion, StoredScope, SuggestInput } from "./types";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export const instructionKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "instructions"] as const,
  layers: (workspaceId: string) => [...instructionKeys.all(workspaceId), "layers"] as const,
  versions: (workspaceId: string, scope: StoredScope) => [...instructionKeys.all(workspaceId), "versions", scope] as const,
  inbox: (workspaceId: string) => [...instructionKeys.all(workspaceId), "inbox"] as const,
  inboxList: (workspaceId: string, status: "open" | "handled", since: string | null) => [...instructionKeys.inbox(workspaceId), status, since ?? ""] as const,
};

/** The workspace's instructions and the caller's own. */
export const instructionLayersQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: instructionKeys.layers(workspaceId),
    queryFn: () => api.request<InstructionLayers>("GET", `${ws(workspaceId)}/instructions`),
  });

export const instructionVersionsQuery = (workspaceId: string, scope: StoredScope) =>
  queryOptions({
    queryKey: instructionKeys.versions(workspaceId, scope),
    queryFn: () => api.request<InstructionVersion[]>("GET", `${ws(workspaceId)}/instructions/${scope}/versions?limit=50`),
  });

/** The newest version and the one before it, for what changed last. `version` is the newest one's, so another save reads them again. */
export const newestVersionsQuery = (workspaceId: string, scope: StoredScope, version: number) =>
  queryOptions({
    queryKey: [...instructionKeys.versions(workspaceId, scope), "newest", version] as const,
    queryFn: () => api.request<InstructionVersion[]>("GET", `${ws(workspaceId)}/instructions/${scope}/versions?limit=2`),
    staleTime: Infinity,
  });

/** The Inbox's items: open (waiting, or an outcome not marked done) or handled since `since`. */
export const instructionsInboxQuery = (workspaceId: string, status: "open" | "handled", since: string | null = null) =>
  queryOptions({
    queryKey: instructionKeys.inboxList(workspaceId, status, since),
    queryFn: () => {
      const query = new URLSearchParams({ status, limit: "100" });
      if (since) query.set("since", since);
      return api.request<InstructionsRequest[]>("GET", `${ws(workspaceId)}/inbox/instructions?${query}`);
    },
  });

export const instructionsApi = {
  put: (workspaceId: string, scope: StoredScope, content: string, baseVersion: number) =>
    api.request<InstructionLayer>("PUT", `${ws(workspaceId)}/instructions/${scope}`, { content, baseVersion }),
  restore: (workspaceId: string, scope: StoredScope, version: number) =>
    api.request<InstructionLayer>("POST", `${ws(workspaceId)}/instructions/${scope}/restore`, { version }),
  suggest: (workspaceId: string, input: SuggestInput) =>
    api.request<{ requestId: string; message: string }>("POST", `${ws(workspaceId)}/instructions/requests`, input),
  approve: (workspaceId: string, requestId: string, message?: string) =>
    api.request<InstructionsRequest>("POST", `${ws(workspaceId)}/instructions/requests/${encodeURIComponent(requestId)}/approve`, message ? { message } : {}),
  deny: (workspaceId: string, requestId: string, message?: string) =>
    api.request<InstructionsRequest>("POST", `${ws(workspaceId)}/instructions/requests/${encodeURIComponent(requestId)}/deny`, message ? { message } : {}),
  markDone: (workspaceId: string, requestIds: string[]) =>
    api.request<{ requestIds: string[] }>("POST", `${ws(workspaceId)}/inbox/instructions/done`, { requestIds }),
};

/** Saves or restores a stored layer, then reads the layers and their versions again. */
export function useLayerChange(workspaceId: string, scope: StoredScope) {
  const queryClient = useQueryClient();
  const settle = () => void queryClient.invalidateQueries({ queryKey: instructionKeys.all(workspaceId) });
  const save = useMutation({
    mutationFn: ({ content, baseVersion }: { content: string; baseVersion: number }) => instructionsApi.put(workspaceId, scope, content, baseVersion),
    onSettled: settle,
  });
  const restore = useMutation({ mutationFn: (version: number) => instructionsApi.restore(workspaceId, scope, version), onSettled: settle });
  return { save, restore };
}
