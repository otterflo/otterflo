import { useQuery } from "@tanstack/react-query";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { AgentLogo, agentDisplayName, type AgentEntry } from "@/lib/agents";
import { providerChip } from "./status";
import type { RunnerServes } from "./types";

/** The agents a runner's heartbeat lists, as the agents list has them (an unknown id keeps its id). */
export function useServedAgents(workspaceId: string, harnesses: readonly string[]): AgentEntry[] {
  const list = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  return harnesses.map(
    (id) =>
      list.data?.find((agent) => agent.id === id) ?? {
        id,
        name: id,
        kind: "coding",
        logo: null,
        builtIn: false,
        available: false,
        unavailableReason: null,
        enabled: true,
        personalSignIn: false,
        models: [],
        modelProviders: [],
      },
  );
}

/** What it serves in words, a fact each: "Claude Code, Codex", "Anthropic, OpenAI", "Billing database". */
export function servesWords(serves: RunnerServes, agents: readonly AgentEntry[]): string[] {
  const words = [
    agents.map((agent) => agentDisplayName(agent, { list: true })).join(", "),
    serves.models.map(providerChip).join(", "),
    serves.sources.length > 1 ? `${serves.sources.length} databases` : (serves.sources[0]?.name ?? ""),
  ].filter(Boolean);
  return words.length ? words : ["No agents or model keys on it yet"];
}

/** Agents by their logos and names, on as many lines as they take. */
export function AgentNames({ agents }: { agents: readonly AgentEntry[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
      {agents.map((agent) => (
        <li key={agent.id} className="flex min-w-0 items-center gap-1.5">
          <AgentLogo agent={agent} size={16} />
          {agentDisplayName(agent, { list: true })}
        </li>
      ))}
    </ul>
  );
}
