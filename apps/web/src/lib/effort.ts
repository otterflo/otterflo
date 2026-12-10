/*
 * Effort and Auto (contracts/model-routing.md): how hard the built-in agent thinks, and the model
 * choice that picks the model for each action. Shared by the chat composer, the task picker,
 * routines and the settings screens. Plain functions, tested in __tests__/effort.test.ts.
 */
import { BUILT_IN_AGENT_ID } from "@/lib/agents/agents";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"] as const;
export type Effort = (typeof EFFORTS)[number];

/** What the API uses when nobody picked one: the chat's, the person's and the workspace's defaults come first. */
export const DEFAULT_EFFORT: Effort = "medium";

export const effortLabels: Record<Effort, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
  ultra: "Ultra",
};

/** One short muted line under a level in a menu: Ultra's says what it does differently. */
export const effortHints: Record<Effort, string | null> = {
  low: null,
  medium: null,
  high: null,
  xhigh: null,
  max: null,
  ultra: "Strongest model, deepest thinking, checks its own work",
};

export function isEffort(value: unknown): value is Effort {
  return typeof value === "string" && (EFFORTS as readonly string[]).includes(value);
}

/** The effort shown: the first known one of `wanted` (picked here, the chat's last), else Medium. */
export function pickEffort(wanted: ReadonlyArray<unknown>): Effort {
  for (const value of wanted) if (isEffort(value)) return value;
  return DEFAULT_EFFORT;
}

/** The effort a person picked in one chat's composer; `chatId` null: a new chat, not made yet. */
export interface EffortPick {
  chatId: string | null;
  effort: Effort;
}

/** The pick that applies in a chat: its own, never another chat's, nor an earlier new chat's. */
export function effortPickIn(pick: EffortPick | null, chatId: string | null): Effort | null {
  return pick && pick.chatId === chatId ? pick.effort : null;
}

/** A new chat's first message made the chat: its pick moves to that chat, so the next new chat starts from the defaults. */
export function effortPickMade(pick: EffortPick | null, madeChatId: string): EffortPick | null {
  return pick && pick.chatId === null ? { chatId: madeChatId, effort: pick.effort } : pick;
}

/** The composer moved to another chat: a new chat's unsent pick goes, so the next new chat starts from the defaults. */
export function effortPickLeft(pick: EffortPick | null): EffortPick | null {
  return pick && pick.chatId === null ? null : pick;
}

/** Auto's model ref: the built-in agent picks the model for each action. */
export const AUTO_MODEL = { provider: "auto", id: "auto" } as const;
export const AUTO_KEY = "auto/auto";
export const AUTO_LABEL = "Auto";
/** The muted detail next to Auto in a model list. */
export const AUTO_DETAIL = "Picks the model";

export function isAutoModel(model: { provider: string; id: string } | null | undefined): boolean {
  return model?.provider === AUTO_MODEL.provider && model.id === AUTO_MODEL.id;
}

/** A run, as far as starting it again or carrying it on needs: its agent, model, and Auto and effort. */
export interface RestartableRun {
  agent: { id: string };
  model: { provider: string; id: string };
  /** On Auto: `model` is only Auto's default. Older servers leave it out. */
  auto?: boolean;
  /** Older servers leave it out. */
  effort?: Effort | null;
}

/**
 * The model and effort to start a run again with, or to carry it on with (contracts/model-routing.md,
 * "Auto"): Auto when it ran on Auto, since its `model` is only Auto's default, else its model; and
 * its own effort, for the built-in agent only, as the composer sends it. A run from an older server,
 * without `auto` or `effort`, starts again on its model at the defaults.
 */
export function restartModel(run: RestartableRun): { model: { provider: string; id: string }; effort?: Effort } {
  const model = run.auto ? { provider: AUTO_MODEL.provider, id: AUTO_MODEL.id } : { provider: run.model.provider, id: run.model.id };
  const effort = run.agent.id === BUILT_IN_AGENT_ID && isEffort(run.effort) ? run.effort : null;
  return effort ? { model, effort } : { model };
}

/** A `model.routed` event's data (contracts/model-routing.md, "In the run view"), or null when it isn't one. */
export interface RoutedModel {
  model: { provider: string; id: string };
  thinking: string | null;
}

export function readRouted(data: unknown): RoutedModel | null {
  const record = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  const model = record?.model && typeof record.model === "object" ? (record.model as Record<string, unknown>) : null;
  if (!model || typeof model.provider !== "string" || typeof model.id !== "string" || !model.id) return null;
  const thinking = typeof record?.thinking === "string" && record.thinking.trim() ? record.thinking.trim() : null;
  return { model: { provider: model.provider, id: model.id }, thinking };
}

/** The run view's quiet line for a routed model call: "Auto → claude-opus-5-5 · high". */
export function routedLine(routed: RoutedModel): string {
  return `${AUTO_LABEL} → ${routed.model.id}${routed.thinking ? ` · ${routed.thinking}` : ""}`;
}
