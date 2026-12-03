/*
 * Fix with agent (contracts/agent-runs.md, "Fix with agent"): `POST /v1/workspaces/:id/fixes { path }`
 * starts a run of the built-in agent on one file that reads as broken, and answers `{ runId }`.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { toolRulesQuery } from "@/features/settings/api";
import { fixAllowed } from "./fix-state";

export interface FixStarted {
  runId: string;
}

export function startFix(workspaceId: string, path: string): Promise<FixStarted> {
  return api.request<FixStarted>("POST", `/v1/workspaces/${encodeURIComponent(workspaceId)}/fixes`, { path });
}

export function useStartFix(workspaceId: string) {
  return useMutation({ mutationFn: (path: string) => startFix(workspaceId, path) });
}

/** Whether the workspace and the person allow the button; undefined while the rules load. */
export function useFixAllowed(workspaceId: string): boolean | undefined {
  const rules = useQuery({ ...toolRulesQuery(workspaceId), staleTime: 60_000 });
  // Rules that can't be read leave the button to the API, which refuses with 403 when it's Off.
  if (rules.isError) return true;
  return fixAllowed(rules.data);
}
