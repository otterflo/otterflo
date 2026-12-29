import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { settlePlace, type PlaceChoices, type PlaceWhere } from "@/features/run-locations/choices";
import { usePlaceChoices } from "@/features/run-locations/use-place-choices";
import { useRunners } from "@/features/runners/api";
import { runnerIdOf, settleWhere, whereOptions, type WhereOption } from "@/features/runners/where";
import type { AgentSettings } from "@/features/settings/api";
import { pickerAgents, type PickerAgent } from "@/features/tasks/picker-state";
import { pickerQueries } from "@/features/tasks/queries";
import type { RoutineDraft } from "./form";
import type { Routine } from "./types";
import type { RoutineEditing } from "./use-routine-draft";

export interface AgentChoices {
  /** False until the workspace's agents and their defaults are here. */
  ready: boolean;
  settings: AgentSettings | undefined;
  agents: readonly PickerAgent[];
  agent: PickerAgent | undefined;
  /** Where its runs can go, and where they go now. Null when there is only one place. */
  places: { choices: PlaceChoices; now: PlaceWhere } | { options: readonly WhereOption[]; now: `runner:${string}` | null } | null;
  /** It ran where only owners and admins send runs, and its owner is neither anymore: saving moves it. */
  leavesRunner: boolean;
  /** The draft with the place its runs go to settled: a place that is gone isn't sent back. */
  withPlace: (draft: RoutineDraft) => RoutineDraft;
  /** What picking another agent or model does to the place: the runner stays while it can take the run. */
  placeFor: (patch: Pick<Partial<RoutineDraft>, "agentId" | "modelKey">) => RoutineDraft["where"];
}

/**
 * What a routine's runs can work with: the workspace's agents, their models, and the places they run at.
 * A new routine starts with the workspace's own agent and that one's first model.
 */
export function useAgentChoices({ draft, settle }: Pick<RoutineEditing, "draft" | "settle">, routine: Routine | null): AgentChoices {
  const { workspace } = useActiveWorkspace();
  const queries = pickerQueries(workspace.id);
  const listed = useQuery({ ...queries.agents, staleTime: 30_000 });
  const settings = useQuery({ ...queries.settings, staleTime: 30_000 });
  const providers = useQuery(queries.providers);
  // Owners and admins send runs to runners. Members have none.
  const remote = useRunners(workspace.id, workspace.role);
  const agents = useMemo(
    () => pickerAgents(listed.data, { defaultModel: settings.data?.defaultModel, providers: providers.data }, remote.runners).runners,
    [listed.data, settings.data?.defaultModel, providers.data, remote.runners],
  );
  const agent = agents.find((entry) => entry.id === draft.agentId);
  const optionsFor = (entry: PickerAgent | undefined, modelKey: string | null) => {
    const model = entry?.models.find((choice) => choice.key === modelKey);
    return whereOptions(remote.runners, { agent: entry?.entry, model: model ? { provider: model.provider, id: model.id } : null, providers: providers.data });
  };

  // Where the server lists places, they take the runners' place: "Automatic" is where the workspace sends
  // what Otterflo starts (contracts/run-locations.md, "The run picker").
  const { choices, loaded } = usePlaceChoices(workspace.id, draft.agentId, { routine: true });
  const now = choices && settlePlace(choices, draft.where ?? "cloud");

  const leavesRunner = !remote.allowed && Boolean(routine?.agent.where) && routine?.agent.where !== "auto";
  useEffect(() => {
    if (leavesRunner && draft.where) settle({ where: null });
  }, [leavesRunner, draft.where]);

  const ready = Boolean(listed.data && settings.data);
  useEffect(() => {
    // A routine that is there keeps what it has until its owner picks something else, also what isn't offered anymore.
    if (!ready || routine) return;
    if (!agent) {
      const usual = agents.find((entry) => entry.id === settings.data?.defaultAgent && entry.available) ?? agents.find((entry) => entry.available);
      if (usual) settle({ agentId: usual.id, modelKey: usual.models[0]?.key ?? null });
    } else if (agent.models.length && !agent.models.some((model) => model.key === draft.modelKey)) {
      settle({ modelKey: agent.models[0]!.key });
    }
  }, [ready, settings.data, agents]);

  return {
    ready,
    settings: settings.data,
    agents,
    agent,
    places: choices ? { choices, now: now! } : loaded ? { options: optionsFor(agent, draft.modelKey), now: draft.where === "auto" ? null : draft.where } : null,
    leavesRunner,
    withPlace: (given) => (now ? { ...given, where: whereOf(now) } : given),
    placeFor: (patch) => {
      // Settled against the new agent's places as soon as they are here.
      if (choices) return draft.where;
      const options = optionsFor(agents.find((entry) => entry.id === (patch.agentId ?? draft.agentId)), patch.modelKey === undefined ? draft.modelKey : patch.modelKey);
      const settled = settleWhere(options, draft.where === "auto" ? "cloud" : (draft.where ?? "cloud"), { loaded: remote.loaded });
      return runnerIdOf(settled) ? (settled as `runner:${string}`) : null;
    },
  };
}

/** A place as a routine keeps it: Otterflo cloud is none. */
export const whereOf = (place: PlaceWhere): RoutineDraft["where"] => (place === "cloud" ? null : (place as `runner:${string}` | "auto"));
