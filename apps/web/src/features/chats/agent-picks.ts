import { isBuiltInAgent, type AgentEntry } from "@/lib/agents";
import { ownPlan, settlePlace, startWhere, type PlaceChoices, type PlaceWhere } from "@/features/run-locations/choices";
import type { Runner, Where } from "@/features/runners/types";
import { asWhere, settleWhere, whereInput, whereOptions, type WhereOption } from "@/features/runners/where";
import { modelChoices, type ModelChoice, type ProviderLabel } from "./picker";
import type { ModelRef } from "./run-types";

/*
 * What goes with a message to an agent: the model picked for it last and the place its run goes to,
 * as far as this agent takes them. The message box shows this for the agent it writes to; a message
 * from elsewhere on the page can be for another one, and reads it here too. Plain functions; every
 * pick is sent in __tests__/box-requests.test.ts.
 */

/** What the person picked before, on this device, and what it is settled with. */
export interface KeptPicks {
  providers: readonly ProviderLabel[] | undefined;
  defaultModel: ModelRef | null | undefined;
  /** The key of the model picked last, by agent. */
  models: Readonly<Record<string, string>>;
  runners: readonly Runner[];
  macs: readonly Runner[];
  /** The runners and Macs have loaded. */
  loaded: boolean;
  /** The place picked last among the runners and Macs (W102). */
  where: string;
  /** The one picked last among an agent's places, with run locations; null for none yet. */
  place: string | null;
}

export interface AgentPicks {
  model: ModelChoice | null;
  whereChoices: WhereOption[];
  /** The place picked last, while it can take this agent and model. */
  runPlace: Where;
  /**
   * With run locations (contracts/run-locations.md, "The run picker"), the agent's places and the
   * person's run order replace those: Automatic by default once the order holds more than Otterflo
   * cloud. Null until they load, and on a server without them.
   */
  chatPlace: PlaceWhere | null;
  /** What the message says about it; nothing for Otterflo cloud. */
  runWhere: Exclude<PlaceWhere, "cloud"> | undefined;
  /** The run goes to the person's own plan (their Mac, server or cloud machine): no model, no effort, no Plan first. */
  onMac: boolean;
  takesEffort: boolean;
}

export function agentPicks(agent: AgentEntry | null, places: PlaceChoices | null, kept: KeptPicks): AgentPicks {
  const models = modelChoices(agent, kept.providers, kept.defaultModel);
  const model = (agent && models.find((choice) => choice.key === kept.models[agent.id])) || models[0] || null;
  const whereChoices = whereOptions(kept.runners, { agent, model: model?.model, providers: kept.providers, kind: "chat" }, kept.macs);
  const runPlace = settleWhere(whereChoices, asWhere(kept.where), { loaded: kept.loaded });
  const chatPlace = places ? settlePlace(places, kept.place ?? (kept.where === "cloud" ? null : kept.where)) : null;
  const runWhere = chatPlace ? startWhere(chatPlace) : whereInput(runPlace);
  const onMac = ownPlan(runWhere);
  return { model, whereChoices, runPlace, chatPlace, runWhere, onMac, takesEffort: Boolean(agent && isBuiltInAgent(agent)) && !onMac };
}
