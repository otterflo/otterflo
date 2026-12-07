import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";

/*
 * The runs at work a person can open (`GET /v1/workspaces/:id/runs/active`, contracts/agent-runs.md):
 * their chats' runs, their teams' task runs, the fixes they started and routines' runs among those,
 * each with what it is, where it runs, what it is doing and whether it waits for them. The API
 * leaves out every run they couldn't open, so nothing here filters by access.
 */

export type ActiveRunKind = "chat" | "task" | "fix" | "routine";
/** `waiting_helpers`: a lead waiting for the agents it started (contracts/agent-swarms.md): not at work, no place, its clock stopped. */
export type ActiveRunStatus = "queued" | "running" | "waiting_approval" | "waiting_helpers";
export type ActivePlaceKind = "cloud" | "mac" | "server" | "runner" | "machine";

export interface ActiveRunEntry {
  id: string;
  kind: ActiveRunKind;
  /** The chat's title, the task's title (its key is `target.taskId`), "Fixing plan.md", or the routine's name. */
  title: string;
  target: { chatId?: string; taskId?: string; path?: string; routineId?: string };
  status: ActiveRunStatus;
  /** What it waits for from this person: their answer to a card, or where it runs. Null otherwise. */
  waiting: { kind: "approval" | "place"; label: string } | null;
  /** Its newest step's line, when this person may read it here; the run's events say the rest. */
  currentStep: string | null;
  place: { kind: ActivePlaceKind; name: string };
  /** When it started, or when it was queued. */
  startedAt: string;
  costUsd: number | null;
  agent: { id: string; name: string };
  startedBy: { userId: string; name: string };
  /** Whether this person may stop it (the API's own rule). */
  canStop: boolean;
  /** On a run that started agents: how many are going, of how many. Null otherwise, and from servers before 2026-12-06. */
  helpers: { going: number; total: number } | null;
}

type Data = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const KINDS: readonly ActiveRunKind[] = ["chat", "task", "fix", "routine"];
const STATUSES: readonly ActiveRunStatus[] = ["queued", "running", "waiting_approval", "waiting_helpers"];
const PLACES: readonly ActivePlaceKind[] = ["cloud", "mac", "server", "runner", "machine"];

/** One entry as the API sends it, or null when it has no id. */
export function parseActiveRun(value: unknown): ActiveRunEntry | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const id = str(data.id);
  if (!id) return null;
  const target = data.target && typeof data.target === "object" ? (data.target as Data) : {};
  const waiting = data.waiting && typeof data.waiting === "object" ? (data.waiting as Data) : null;
  const place = data.place && typeof data.place === "object" ? (data.place as Data) : {};
  const agent = data.agent && typeof data.agent === "object" ? (data.agent as Data) : {};
  const person = data.startedBy && typeof data.startedBy === "object" ? (data.startedBy as Data) : {};
  const kind = KINDS.find((each) => each === data.kind) ?? "chat";
  const cost = data.costUsd;
  return {
    id,
    kind,
    title: str(data.title) ?? "",
    target: {
      ...(str(target.chatId) ? { chatId: str(target.chatId)! } : {}),
      ...(str(target.taskId) ? { taskId: str(target.taskId)! } : {}),
      ...(str(target.path) ? { path: str(target.path)! } : {}),
      ...(str(target.routineId) ? { routineId: str(target.routineId)! } : {}),
    },
    status: STATUSES.find((each) => each === data.status) ?? "running",
    waiting:
      waiting && (waiting.kind === "approval" || waiting.kind === "place") ? { kind: waiting.kind, label: str(waiting.label) ?? "" } : null,
    currentStep: str(data.currentStep),
    place: { kind: PLACES.find((each) => each === place.kind) ?? "cloud", name: str(place.name) ?? "Otterflo cloud" },
    startedAt: str(data.startedAt) ?? "",
    costUsd: typeof cost === "number" && Number.isFinite(cost) ? cost : null,
    agent: { id: str(agent.id) ?? "", name: str(agent.name) ?? "" },
    startedBy: { userId: str(person.userId) ?? "", name: str(person.name) ?? "" },
    canStop: data.canStop === true,
    helpers: helperCounts(data.helpers),
  };
}

/** A lead's `helpers`: whole counts, going never above the total. */
function helperCounts(value: unknown): ActiveRunEntry["helpers"] {
  const data = value && typeof value === "object" ? (value as Data) : null;
  const whole = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  if (!data) return null;
  const total = whole(data.total);
  return total > 0 ? { going: Math.min(whole(data.going), total), total } : null;
}

export function parseActiveRuns(value: unknown): ActiveRunEntry[] {
  if (!Array.isArray(value)) return [];
  return value.map(parseActiveRun).filter((entry): entry is ActiveRunEntry => entry !== null);
}

export const runsApi = {
  /** The runs at work this person can open, newest first. A server without the list answers none. */
  active: async (workspaceId: string): Promise<ActiveRunEntry[]> => {
    try {
      return parseActiveRuns(await api.request<unknown>("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/runs/active`));
    } catch (error) {
      if (isApiError(error, "not_found")) return [];
      throw error;
    }
  },
};

export const runKeys = {
  /** Apart from the status bar's lists (`chatKeys.activeRuns`), which owners and admins read for everyone. */
  running: (workspaceId: string) => ["workspaces", workspaceId, "runs", "running"] as const,
};

/**
 * The Running list. Read every 15 seconds, as the status bar's runs are; between reads each run's
 * own events keep its row live, and a run that starts or ends here reads the list again at once.
 */
export const runningQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: runKeys.running(workspaceId),
    queryFn: () => runsApi.active(workspaceId),
    refetchInterval: 15_000,
    retry: false,
  });
