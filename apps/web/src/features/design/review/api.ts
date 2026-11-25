/*
 * The checks of a design request (contracts/design.md, "Design requests"):
 * `GET /v1/workspaces/:id/designs/:nodeId/checks`, the task page's "Before you approve".
 */
import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { DesignChecks } from "./checks";

export const reviewKeys = {
  checks: (workspaceId: string, nodeId: string) => ["workspaces", workspaceId, "designs", nodeId, "checks"] as const,
};

export const designChecksQuery = (workspaceId: string, nodeId: string) =>
  queryOptions({
    queryKey: reviewKeys.checks(workspaceId, nodeId),
    queryFn: () => api.request<DesignChecks>("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/designs/${encodeURIComponent(nodeId)}/checks`),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
