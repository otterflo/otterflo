/**
 * A person's cloud machine through the product API (contracts/agent-runs.md, "Endpoints"): the
 * caller's machine in the workspace, setting it up, Sign in to Claude (a terminal), signing out and
 * forgetting it. Signed in only: API keys and agents get 403.
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { Machine, MachineEnvelope, TerminalRef } from "./types";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const machine = (machineId: string) => `/v1/machines/${encodeURIComponent(machineId)}`;

export const machineKeys = {
  mine: (workspaceId: string) => ["workspaces", workspaceId, "machines", "mine"] as const,
};

/** Quickly while something is happening to it, else now and then (a sweep can pause it). */
export function machinePollMs(envelope: MachineEnvelope | undefined): number | false {
  const current = envelope?.machine;
  if (!current) return false;
  if (current.state === "creating" || current.state === "resuming" || current.signIn === "signing_in") return 2_000;
  return current.state === "gone" ? false : 30_000;
}

export const myMachineQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: machineKeys.mine(workspaceId),
    queryFn: () => api.request<MachineEnvelope>("GET", `${ws(workspaceId)}/machines/mine`),
    staleTime: 5_000,
    retry: false,
  });

export function useMyMachine(workspaceId: string) {
  return useQuery({ ...myMachineQuery(workspaceId), refetchInterval: (query) => machinePollMs(query.state.data) });
}

/** Whether this server offers cloud machines, for the list of settings pages. `ask` false leaves the server alone. */
export function useMachinesOffered(workspaceId: string, ask = true): boolean {
  const query = useQuery({ ...myMachineQuery(workspaceId), staleTime: 60_000, enabled: ask });
  return query.data?.offered === true;
}

function useMachineMutation<T, V>(workspaceId: string, call: (input: V) => Promise<T>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSettled: () => queryClient.invalidateQueries({ queryKey: machineKeys.mine(workspaceId) }),
  });
}

export function useSetUpMachine(workspaceId: string) {
  return useMachineMutation(workspaceId, () => api.request<Machine>("POST", `${ws(workspaceId)}/machines/mine`));
}

/**
 * Sign in to Claude: a terminal for 10 minutes. A sign-in already open answers with its id
 * (`409 terminal_open`), and the page takes that one up again.
 */
export function useSignIn(workspaceId: string) {
  return useMachineMutation(workspaceId, async (machineId: string): Promise<TerminalRef> => {
    try {
      return (await api.request<{ terminal: TerminalRef }>("POST", `${machine(machineId)}/sign-in`)).terminal;
    } catch (error) {
      const open = isApiError(error, "terminal_open") ? (error.body as { error?: { terminalId?: string } } | undefined)?.error?.terminalId : undefined;
      if (open) return { id: open, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() };
      throw error;
    }
  });
}

export function useSignOut(workspaceId: string) {
  return useMachineMutation(workspaceId, (machineId: string) => api.request<Machine>("POST", `${machine(machineId)}/sign-out`));
}

export function useForgetMachine(workspaceId: string) {
  return useMachineMutation(workspaceId, (machineId: string) => api.request<Machine>("DELETE", machine(machineId)));
}
