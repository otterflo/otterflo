import { infiniteQueryOptions } from "@tanstack/react-query";
import type { HistoryAnswer } from "@/features/changes/history-answer";
import { api } from "@/lib/api";

/** Under the design's other queries: an agent's step that has those read again has this read again too (features/chats/tool-refresh.ts). */
export const designHistoryKey = (workspaceId: string, designId: string) => ["workspaces", workspaceId, "designs", designId, "history"] as const;

/** What changed in these folders, sixty changes at a time, the newest first (contracts/product-api.md, "History"). */
export const designHistoryQuery = (workspaceId: string, designId: string, folders: readonly string[]) =>
  infiniteQueryOptions({
    queryKey: designHistoryKey(workspaceId, designId),
    queryFn: ({ pageParam }) => {
      const asked = new URLSearchParams(folders.map((id) => ["folderId", id]));
      if (pageParam) asked.set("before", pageParam);
      return api.request<HistoryAnswer>("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/history?${asked}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    staleTime: 0,
  });
