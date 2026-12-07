import { queryOptions, useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { LeadAgent } from "./activity";
import { runSwarmFields } from "./parse";

export type { LeadAgent } from "./activity";

/*
 * "OpenCode, started by Claude Code for Alex Morgan" (contracts/agent-swarms.md, "What people see",
 * Activity): who made a change, with the agent that started the agent that made it. Derived from
 * each change's `runId`, so storage records nothing new: a version's `createdBy.runId` names its
 * run, and the Run's `helper.lead.agent` names its lead's agent. The task's activity and comments
 * carry `lead` already.
 */

/** A run's lead's agent: never changes, so it is read once. Null for a run no run started, or one the reader can't see. */
export const runLeadQuery = (runId: string) =>
  queryOptions({
    queryKey: ["swarms", "run", runId, "lead"] as const,
    queryFn: async (): Promise<LeadAgent | null> => {
      try {
        const run = await api.request<unknown>("GET", `/v1/runs/${encodeURIComponent(runId)}`);
        const lead = runSwarmFields(run).helper?.lead.agent;
        return lead?.name ? { id: lead.id, name: lead.name } : null;
      } catch (error) {
        if (isApiError(error) && (error.status === 403 || error.status === 404)) return null;
        throw error;
      }
    },
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 30 * 60_000,
    retry: false,
  });

/** The runs behind some changes, each read once: `leadOf(runId)` is its lead's agent, or null. */
export function useRunLeads(runIds: ReadonlyArray<string | null | undefined>): (runId: string | null | undefined) => LeadAgent | null {
  const ids = useMemo(() => [...new Set(runIds.filter((id): id is string => Boolean(id)))].sort(), [runIds]);
  const results = useQueries({ queries: ids.map((id) => runLeadQuery(id)) });
  const data = results.map((result) => result.data ?? null);
  // A new function only when a lead was read, so lists built from it stay put.
  const key = ids.map((id, index) => `${id}:${data[index]?.name ?? ""}`).join("|");
  return useMemo(() => {
    const leads = new Map(ids.map((id, index) => [id, data[index] ?? null] as const));
    return (runId: string | null | undefined) => (runId ? (leads.get(runId) ?? null) : null);
  }, [key]);
}
