/**
 * Run locations as the product API serves them (contracts/run-locations.md): places, a person's
 * run order, the workspace's bounds, where a run went, the Inbox's `run_place` cards and a
 * runner's sign-in code. Times are ISO 8601 strings.
 */

export type PlaceKind = "mac" | "server" | "runner" | "cloud" | "machine";

/** A place's state now: `busy` is online with every slot taken; `off` the workspace turned that kind off. */
export type PlaceState = "ready" | "asleep" | "offline" | "busy" | "signed_out" | "off" | "unavailable";

/** Who pays the model (the person's plan, or API keys), and whose computer (their own, or Otterflo's sandbox time). */
export interface PlaceBilling {
  model: "plan" | "keys";
  compute: "own" | "otterflo";
}

export interface Place {
  /** As a start names it: `cloud`, `mac:<id>`, `server:<id>`, `runner:<id>`. */
  where: string;
  kind: PlaceKind;
  name: string;
  billing: PlaceBilling;
  state: PlaceState;
  /** The harness ids it can run now. */
  agents: string[];
  /** The API's sentence when it can't take the run. */
  reason: string | null;
}

export type WhenItCosts = "wait" | "ask" | "allow";
export type WhenAway = "move" | "ask" | "wait";

export interface RunOrder {
  order: Place[];
  whenItCosts: WhenItCosts;
  whenAway: WhenAway;
  moveAfterSeconds: number;
  /** Agents the person's runs start may use their own plan (contracts/agent-swarms.md, "Plans"); older servers leave it out. */
  helpersOnMyPlan?: boolean;
}

export interface RunOrderInput {
  order: Array<{ where: string }>;
  whenItCosts?: WhenItCosts;
  whenAway?: WhenAway;
  moveAfterSeconds?: number;
  helpersOnMyPlan?: boolean;
}

export interface RunLocationSettings {
  allow: { mac: boolean; server: boolean; machine: boolean };
  keysFallback: "within_budget" | "never";
  otterfloStarts: { where: string; then: "cloud" | null };
  defaultOrder: Array<{ where: string }>;
}

export type RunLocationSettingsPatch = Partial<{
  allow: Partial<RunLocationSettings["allow"]>;
  keysFallback: RunLocationSettings["keysFallback"];
  otterfloStarts: { where: string; then?: "cloud" | null };
}>;

export type FallbackReason = "asleep" | "offline" | "not_taken" | "signed_out" | "moved";

export interface PlaceRef {
  where: string;
  name: string;
}

export interface PlaceOffer extends PlaceRef {
  billing: PlaceBilling;
  costs: boolean;
}

/** What a Run gains: where it is, why it isn't where it was meant to go, and what it waits for. */
export interface RunLocationFields {
  location?: (PlaceRef & { kind: PlaceKind; billing: PlaceBilling }) | null;
  fallback?: {
    from: PlaceRef;
    reason: FallbackReason;
    billingChanged: boolean;
    allowedBy: "setting" | "person" | null;
    at: string;
    /** On a moved run: repos whose changes the old place couldn't push, which stay there (contracts/github.md, "Moving keeps the code"). */
    notPushed?: Array<{ mountId: string; repo: string; reason: string }>;
  } | null;
  movedFrom?: { runId: string } | null;
  waiting?: { for: PlaceRef; since: string; reason: FallbackReason; offers: PlaceOffer[] } | null;
}

/** One `run_place` card: a run of the person's that waits for an away place. */
export interface InboxRunPlace {
  runId: string;
  kind: "run_place";
  runKind: "task" | "chat";
  taskId: string | null;
  chatId: string | null;
  agent: { id: string; name: string };
  /** It was working when its place went away (Finish there), or hasn't started (Run it there). */
  working: boolean;
  waiting: NonNullable<RunLocationFields["waiting"]>;
  message: string;
  keptWaitingAt: string | null;
}

/** `GET /v1/runner/device-codes/:userCode`: what asked for the code. */
export interface DeviceCodeRequest {
  name: string;
  os: string;
  arch: string;
  version: string;
  askedAt: string;
  askedFrom: string | null;
  expiresAt: string;
  status: "pending" | "approved" | "denied";
}

/** "Just me" (a personal server) or the workspace (a team server). */
export type DeviceCodeKind = "server" | "workspace";

/** A server's or a team server's health from its last heartbeat. */
export interface RunnerHealth {
  docker: "ok" | "down" | null;
  runtime: "runc" | "runsc" | null;
  view: "fuse" | "copy" | null;
  sessions: boolean;
  diskFreeMb: number | null;
  memoryFreeMb: number | null;
  images: Record<string, "ready" | "pulling" | "missing">;
}

/** A Mac's "Keep this Mac awake for runs". */
export type KeepAwake = "running_on_power" | "running" | "on_power" | "never";
