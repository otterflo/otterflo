/*
 * Run locations in plain words (contracts/run-locations.md, "What people see"): a place's state,
 * who pays there, Automatic's line in the picker, a run's note when it went elsewhere or waits,
 * a server's health, a Mac's keep-awake setting and a runner's sign-in code. Screens name the
 * place itself ("Alex's MacBook Pro", "alex-server", "Otterflo cloud"), never "runner" or
 * "sandbox" to members. Plain functions, tested on their own (__tests__/words.test.ts).
 */
import type { FallbackReason, KeepAwake, Place, PlaceBilling, PlaceKind, PlaceState, RunLocationFields, RunnerHealth, WhenAway, WhenItCosts } from "./types";

export const STATE_WORDS: Record<PlaceState, string> = {
  ready: "Ready",
  asleep: "Asleep",
  offline: "Offline",
  busy: "Busy",
  signed_out: "Signed out",
  off: "Turned off",
  unavailable: "Can't run it",
};

/** Ready, there but not free to take the run now, or neither. */
export function stateTone(state: PlaceState): "ok" | "wait" | "off" {
  if (state === "ready") return "ok";
  if (state === "busy" || state === "asleep" || state === "signed_out") return "wait";
  return "off";
}

/** Signing in there is the only thing a place waits for a person with, and what is drawn in amber: a computer asleep waits for nobody. */
export const waitsForSignIn = (state: PlaceState) => state === "signed_out";

/** A place that takes a run now: a busy one too, where the run waits for a free slot. */
export const takesRuns = (state: PlaceState) => state === "ready" || state === "busy";

/** "Your Claude plan": the plan words for an agent's harness, as the API's Mac rows say them. */
export function planName(harness: string | null | undefined): string {
  if (harness === "codex") return "Your ChatGPT plan";
  if (harness === "antigravity") return "Your Google plan";
  if (harness === "claude-code") return "Your Claude plan";
  return "Your own plan";
}

/** Who pays the model and whose computer it is, in words: "Your Claude plan" and "Your computer", or "Acme's keys" and "Otterflo sandbox time". */
export function billingHints(
  place: { kind: PlaceKind; billing: PlaceBilling },
  options: { workspaceName: string; harness?: string | null },
): { model: string; compute: string } {
  const model = place.billing.model === "plan" ? planName(options.harness) : `${options.workspaceName}'s keys`;
  const compute =
    place.billing.compute === "otterflo"
      ? "Otterflo sandbox time"
      : place.kind === "mac" || place.kind === "server"
        ? "Your computer"
        : place.kind === "runner"
          ? `${options.workspaceName}'s computer`
          : "This server's runners";
  return { model, compute };
}

/** One line: "Your Claude plan · Your computer". */
export const billingLine = (place: { kind: PlaceKind; billing: PlaceBilling }, options: { workspaceName: string; harness?: string | null }) => {
  const hints = billingHints(place, options);
  return `${hints.model} · ${hints.compute}`;
};

/** How a place's kind reads on a row: "Your Mac", "Your server", "Team server", "Otterflo cloud". */
export const KIND_WORDS: Record<PlaceKind, string> = { mac: "Your computer", server: "Your server", runner: "Team server", cloud: "Otterflo cloud", machine: "Your cloud machine" };

/** A place's line in the run order: what it is, unless its name says so, who pays, and whose computer where that isn't said yet. */
export function placeLine(place: Pick<Place, "kind" | "name" | "billing">, options: { workspaceName: string; harness?: string | null }): string {
  const hints = billingHints(place, options);
  const kind = place.kind === "cloud" || KIND_WORDS[place.kind] === place.name ? null : KIND_WORDS[place.kind];
  const computer = kind && place.billing.compute === "own" ? null : hints.compute;
  return [kind, hints.model, computer].filter(Boolean).join(" · ");
}

const AWAY: Record<PlaceState, string> = {
  ready: "is ready",
  busy: "is busy",
  asleep: "is asleep",
  offline: "is offline",
  signed_out: "is signed out",
  off: "is turned off",
  unavailable: "can't run it",
};

/**
 * Automatic's line in the picker: the place it would use now, and why when that isn't the first
 * in the order. "Automatic · alex-server now (Alex's MacBook Pro is asleep)". Null when the order
 * holds only one place, which Automatic then simply is.
 */
export function automaticLine(order: readonly Place[]): { now: Place | null; text: string } {
  const now = order.find((place) => takesRuns(place.state)) ?? null;
  const first = order[0];
  if (!first) return { now: null, text: "Automatic" };
  if (!now) return { now: null, text: `Automatic · waits for ${first.name}` };
  if (now === first) return { now, text: `Automatic · ${now.name} now` };
  return { now, text: `Automatic · ${now.name} now (${first.name} ${AWAY[first.state]})` };
}

const WHY: Record<FallbackReason, string> = {
  asleep: "is asleep",
  offline: "is offline",
  not_taken: "didn't pick it up",
  signed_out: "is signed out",
  moved: "went away",
};

const at = (place: { where: string }, name: string) => (place.where === "cloud" ? `in ${name}` : `on ${name}`);

/** A run's note about its place, as the person and as a teammate read it (contracts/run-locations.md, "What people see"). */
export interface RunPlaceNote {
  /** What happened, in a line. */
  title: string;
  /** More for the run's person: who pays now, or what didn't come along. */
  detail: string | null;
  /** Who pays changed: shown with the billing words. */
  billingChanged: boolean;
  tone: "moved" | "waiting";
}

export function runPlaceNote(
  fields: RunLocationFields,
  options: { mine: boolean; workspaceName: string; agentName?: string; harness?: string | null },
): RunPlaceNote | null {
  const { location, fallback, waiting } = fields;
  if (waiting) {
    if (!options.mine) return { title: `Waiting for ${waiting.for.name}`, detail: null, billingChanged: false, tone: "waiting" };
    const offer = waiting.offers[0];
    const detail = offer ? `${offer.name} could run it now on ${billingHints({ kind: offer.where === "cloud" ? "cloud" : "runner", billing: offer.billing }, options).model}.` : null;
    return { title: `Waiting for ${waiting.for.name}, which ${WHY[waiting.reason]}.`, detail, billingChanged: false, tone: "waiting" };
  }
  if (!fallback || !location) return null;
  if (fallback.reason === "moved") {
    if (!options.mine) return { title: `Moved from ${fallback.from.name} to ${location.name}`, detail: null, billingChanged: fallback.billingChanged, tone: "moved" };
    const agent = options.agentName ?? "The agent";
    return {
      title: `${fallback.from.name} went away while ${agent} was working, so it carried on ${location.where === "cloud" ? "in" : "at"} ${location.name}.`,
      detail: movedDetail(fallback.from.name, fallback.notPushed),
      billingChanged: fallback.billingChanged,
      tone: "moved",
    };
  }
  if (!options.mine) return { title: `Ran ${at(location, location.name)}`, detail: null, billingChanged: fallback.billingChanged, tone: "moved" };
  const hints = billingHints(location, options);
  return {
    title: `${fallback.from.name} ${WHY[fallback.reason]}, so this ran ${at(location, location.name)}.`,
    detail: fallback.billingChanged ? `On ${hints.model}${fallback.allowedBy === "setting" ? ", as your run order allows" : ""}.` : hints.model,
    billingChanged: fallback.billingChanged,
    tone: "moved",
  };
}

/**
 * What a moved run carried: by default, that edits after the place went away aren't here; when it
 * says which repos didn't push, those by name (contracts/github.md, "Moving keeps the code").
 */
function movedDetail(from: string, notPushed: ReadonlyArray<{ repo: string }> | undefined): string {
  if (!notPushed?.length) return `Changes made on ${from} after it went away aren't here yet.`;
  const repos = [...new Set(notPushed.map((item) => item.repo))];
  const named = repos.length === 1 ? repos[0] : `${repos.slice(0, -1).join(", ")} and ${repos.at(-1)}`;
  return `Changes in ${named} on ${from} weren't pushed: they are still there.`;
}

// --- the run order's settings -----------------------------------------------------------------

export const WHEN_IT_COSTS_OPTIONS: ReadonlyArray<{ value: WhenItCosts; label: string; detail: string }> = [
  { value: "wait", label: "Wait for my first place", detail: "It waits, and offers to run it there." },
  { value: "ask", label: "Ask me", detail: "A card in your Inbox asks first." },
  { value: "allow", label: "Run it there", detail: "Within your run's budget." },
];

export const WHEN_AWAY_OPTIONS: ReadonlyArray<{ value: WhenAway; label: string; detail: string }> = [
  { value: "move", label: "Move it to the next place", detail: "A run on a person’s own computer with repo changes asks first." },
  { value: "ask", label: "Ask me", detail: "A card in your Inbox asks first." },
  { value: "wait", label: "Wait for it", detail: "Up to a day." },
];

export const MOVE_AFTER_OPTIONS: readonly number[] = [60, 120, 300, 600, 1800];

export const minutesText = (seconds: number) => (seconds < 120 ? "1 minute" : `${Math.round(seconds / 60)} minutes`);

// --- a Mac's keep awake -----------------------------------------------------------------------

export const KEEP_AWAKE_OPTIONS: ReadonlyArray<{ value: KeepAwake; label: string }> = [
  { value: "running_on_power", label: "While a run goes and it's plugged in" },
  { value: "running", label: "While a run goes, on battery too" },
  { value: "on_power", label: "Whenever it's plugged in" },
  { value: "never", label: "Never" },
];

export const keepAwakeLabel = (value: KeepAwake) => KEEP_AWAKE_OPTIONS.find((option) => option.value === value)?.label ?? KEEP_AWAKE_OPTIONS[0]!.label;

/** What the card says it can't do: "Closing the lid still puts it to sleep. Runs then go to alex-server." */
export function keepAwakeNote(next: string | null): string {
  return next ? `Closing the lid still puts it to sleep. Runs then go to ${next}.` : "Closing the lid still puts it to sleep.";
}

// --- servers ----------------------------------------------------------------------------------

const IMAGE_NAMES: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", opencode: "OpenCode", otterflo: "Otterflo" };

/** A server's health in a line: its first problem, or what it runs with. */
export function healthLine(health: RunnerHealth | null | undefined): { ok: boolean; text: string } | null {
  if (!health) return null;
  if (health.docker === "down") return { ok: false, text: "Docker isn't running there" };
  const missing = Object.entries(health.images).find(([, state]) => state === "missing");
  if (missing) return { ok: false, text: `${IMAGE_NAMES[missing[0]] ?? missing[0]}'s image is missing` };
  if (health.diskFreeMb !== null && health.diskFreeMb < 2048) return { ok: false, text: `${Math.max(0, Math.round(health.diskFreeMb / 1024))} GB of disk left` };
  const pulling = Object.entries(health.images).find(([, state]) => state === "pulling");
  const parts = [health.runtime === "runsc" ? "gVisor" : health.runtime === "runc" ? "Docker" : null, health.view === "fuse" ? "Workspace view" : health.view === "copy" ? "Copies files" : null];
  if (pulling) parts.push(`Getting ${IMAGE_NAMES[pulling[0]] ?? pulling[0]}`);
  return { ok: true, text: parts.filter(Boolean).join(" · ") || "Docker is running" };
}

// --- a runner's sign-in code ------------------------------------------------------------------

const ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";

/** What a person typed, as the 8 letters, or null when it can't be a code (the API's own rule). */
export function normalizeCode(value: string): string | null {
  const letters = value.toUpperCase().replace(/[\s-]/g, "");
  if (letters.length !== 8 || [...letters].some((letter) => !ALPHABET.includes(letter))) return null;
  return letters;
}

/** "WDJB-MJHT". */
export const formatCode = (letters: string) => `${letters.slice(0, 4)}-${letters.slice(4)}`;

/** As the person types: letters of the alphabet only, the dash after four. */
export function typedCode(value: string): string {
  const letters = value
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 8);
  return letters.length > 4 ? formatCode(letters) : letters;
}

/** "Linux · x86_64 · otterflo-runner 0.4.0". */
export function systemLine(request: { os: string; arch: string; version: string }): string {
  const os = request.os.toLowerCase() === "linux" ? "Linux" : request.os.toLowerCase() === "darwin" ? "macOS" : request.os;
  return `${os} · ${request.arch} · otterflo-runner ${request.version}`;
}
