/**
 * Agent runs, their events and approvals, as the product API serves them (contracts/agent-runs.md).
 * Times are ISO 8601 strings.
 */

export type RunStatus = "queued" | "running" | "waiting_approval" | "finished" | "failed" | "stopped";
export type RunKind = "chat" | "task";
export type RunMode = "ask_before_changes" | "accept_edits" | "full_access";

export const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ["queued", "running", "waiting_approval"];

/** Queued, running or waiting for an approval: the agent may still act. */
export function isActiveRunStatus(status: string | null | undefined): boolean {
  return (ACTIVE_RUN_STATUSES as readonly string[]).includes(status ?? "");
}

/** A person, as shown next to a run or an approval. */
export interface PersonRef {
  userId: string;
  name: string;
}

export interface RunAgent {
  id: string;
  name: string;
  /** `otterflo` for the built-in agent; coding agents name their own harness. */
  harness: string;
}

export interface ModelRef {
  provider: string;
  id: string;
}

export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  /** Null when the model has no price in the worker's price table. */
  costCents: number | null;
}

export interface Run {
  id: string;
  workspaceId: string;
  kind: RunKind;
  chatId: string | null;
  taskId: string | null;
  agent: RunAgent;
  model: ModelRef;
  /** The person the run acts for. */
  startedBy: PersonRef;
  status: RunStatus;
  mode: RunMode;
  budget: { maxCostCents: number; maxMinutes: number };
  usage: RunUsage;
  sandbox: { kind: string } | null;
  summary: string | null;
  error: string | null;
  changedFiles: string[];
  conflicts: string[];
  /** An owner or admin looking at someone else's chat run: no summary, files or events. */
  contentHidden: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export type ApprovalStatus = "pending" | "allowed" | "denied" | "canceled" | "expired";
export type ApprovalDecision = "allow_once" | "always_allow" | "deny";

export interface Approval {
  id: string;
  runId: string;
  /** The rule key, such as `write_file` or `shell`. */
  tool: string;
  /** Short and plain: "Save plan.md". */
  title: string;
  /** One plain sentence: "Otterflo wants to save /General/plan.md." */
  details: string;
  /** The tool input with secrets removed. */
  input: Record<string, unknown>;
  /** The input was too long and was cut: what the card shows isn't all the agent would send. */
  inputTruncated?: boolean;
  /** The person the run acts for: only they can answer. */
  requestedFor: PersonRef;
  createdAt: string;
  status: ApprovalStatus;
  decision: ApprovalDecision | null;
  message: string | null;
  decidedAt: string | null;
  /** Set when the MCP server holds the call: after this the approval expires. */
  expiresAt: string | null;
  /** Where the run came from, for the Inbox. */
  run?: { kind: RunKind; chatId: string | null; taskId: string | null; agent: { id: string; name: string } };
}

export type StepStatus = "ok" | "error" | "denied";

/**
 * The server-sent events of a run, with their `seq`. In a shared chat, parts that came from a
 * folder the reader can't open arrive redacted (contracts/chat-sharing.md, "Hidden parts"):
 * `hidden` lists the folders, in place of the text, title or summary.
 */
export type RunEvent =
  | { type: "run.started"; seq: number; run: Run | null }
  | { type: "message.delta"; seq: number; text: string; hidden?: string[] }
  | { type: "message.completed"; seq: number; messageId: string | null; text: string; hidden?: string[] }
  | {
      type: "step.started";
      seq: number;
      stepId: string;
      tool: { name: string; server: string };
      title: string;
      /** The folder the step used, when it is hidden from this reader. */
      hidden?: string;
    }
  | { type: "step.finished"; seq: number; stepId: string; status: StepStatus; summary: string }
  | { type: "approval.requested"; seq: number; approval: Approval }
  | {
      type: "approval.resolved";
      seq: number;
      approvalId: string;
      status: "allowed" | "denied" | "expired";
      decision: ApprovalDecision | null;
      by: PersonRef | null;
    }
  | {
      type: "run.finished";
      seq: number;
      status: "finished" | "stopped";
      summary: string | null;
      usage: RunUsage | null;
      changedFiles: string[];
      conflicts: string[];
    }
  | {
      type: "run.failed";
      seq: number;
      error: string;
      summary: string | null;
      usage: RunUsage | null;
      changedFiles: string[];
      conflicts: string[];
    }
  | { type: "run.stopped"; seq: number; by: PersonRef | null };

export type RunEventType = RunEvent["type"];

/** After these a run sends nothing more, and its stream ends. */
export const FINAL_EVENT_TYPES: readonly RunEventType[] = ["run.finished", "run.failed"];

type Data = Record<string, unknown>;

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
/** The folders a hidden part came from. */
const sources = (value: unknown): string[] => strings(value).filter((name) => name.trim() !== "");

function person(value: unknown): PersonRef | null {
  if (!value || typeof value !== "object") return null;
  const { userId, name } = value as Data;
  return typeof userId === "string" ? { userId, name: typeof name === "string" ? name : "" } : null;
}

function usage(value: unknown): RunUsage | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const count = (item: unknown) => (typeof item === "number" && Number.isFinite(item) && item > 0 ? item : 0);
  const cost = data.costCents;
  return {
    inputTokens: count(data.inputTokens),
    outputTokens: count(data.outputTokens),
    costCents: typeof cost === "number" && Number.isFinite(cost) ? cost : null,
  };
}

function approval(value: unknown): Approval | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const id = str(data.id);
  const tool = str(data.tool);
  if (!id || !tool) return null;
  const status = str(data.status);
  return {
    id,
    runId: str(data.runId) ?? "",
    tool,
    title: str(data.title) || tool,
    details: str(data.details) ?? "",
    input: data.input && typeof data.input === "object" && !Array.isArray(data.input) ? (data.input as Data) : {},
    ...(data.inputTruncated === true ? { inputTruncated: true } : {}),
    requestedFor: person(data.requestedFor) ?? { userId: "", name: "" },
    createdAt: str(data.createdAt) ?? "",
    status: (["pending", "allowed", "denied", "canceled", "expired"].includes(status ?? "") ? status : "pending") as ApprovalStatus,
    decision: (["allow_once", "always_allow", "deny"].includes(str(data.decision) ?? "") ? data.decision : null) as ApprovalDecision | null,
    message: str(data.message),
    decidedAt: str(data.decidedAt),
    expiresAt: str(data.expiresAt),
    run: data.run && typeof data.run === "object" ? (data.run as Approval["run"]) : undefined,
  };
}

/**
 * A server-sent event as a typed run event, or null when its name is unknown or its data is not
 * what the contract says. Fields the client doesn't need are dropped.
 */
export function parseRunEvent(type: string, raw: unknown): RunEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Data;
  const seq = typeof data.seq === "number" && Number.isInteger(data.seq) ? data.seq : null;
  if (seq === null) return null;
  switch (type) {
    case "run.started":
      return { type, seq, run: data.run && typeof data.run === "object" ? (data.run as Run) : null };
    case "message.delta": {
      if (data.hidden === true) return { type, seq, text: "", hidden: sources(data.sources) };
      const text = str(data.text);
      return text === null ? null : { type, seq, text };
    }
    case "message.completed": {
      if (data.hidden === true) return { type, seq, messageId: str(data.messageId), text: "", hidden: sources(data.sources) };
      const text = str(data.text);
      return text === null ? null : { type, seq, messageId: str(data.messageId), text };
    }
    case "step.started": {
      const stepId = str(data.stepId);
      if (stepId && data.hidden === true) {
        const source = str(data.source) ?? "";
        return { type, seq, stepId, tool: { name: "", server: "" }, title: "", hidden: source };
      }
      const tool = data.tool && typeof data.tool === "object" ? (data.tool as Data) : {};
      const name = str(tool.name);
      if (!stepId || !name) return null;
      return { type, seq, stepId, tool: { name, server: str(tool.server) ?? "otterflo" }, title: str(data.title) || name };
    }
    case "step.finished": {
      const stepId = str(data.stepId);
      const status = str(data.status);
      if (!stepId) return null;
      if (status !== "ok" && status !== "error" && status !== "denied") {
        // A redacted step may finish without saying how; it simply stops running.
        return data.hidden === true ? { type, seq, stepId, status: "ok", summary: "" } : null;
      }
      return { type, seq, stepId, status, summary: data.hidden === true ? "" : (str(data.summary) ?? "") };
    }
    case "approval.requested": {
      const parsed = approval(data.approval);
      return parsed ? { type, seq, approval: parsed } : null;
    }
    case "approval.resolved": {
      const approvalId = str(data.approvalId);
      if (!approvalId) return null;
      const decision = str(data.decision);
      const status = str(data.status);
      const resolved: "allowed" | "denied" | "expired" =
        status === "expired" || status === "denied" || status === "allowed"
          ? status
          : decision === "deny"
            ? "denied"
            : "allowed";
      return {
        type,
        seq,
        approvalId,
        status: resolved,
        decision: decision === "allow_once" || decision === "always_allow" || decision === "deny" ? decision : null,
        by: person(data.by),
      };
    }
    case "run.finished":
      return {
        type,
        seq,
        status: data.status === "stopped" ? "stopped" : "finished",
        summary: str(data.summary),
        usage: usage(data.usage),
        changedFiles: strings(data.changedFiles),
        conflicts: strings(data.conflicts),
      };
    case "run.failed":
      return {
        type,
        seq,
        error: str(data.error) || "The run failed.",
        summary: str(data.summary),
        usage: usage(data.usage),
        changedFiles: strings(data.changedFiles),
        conflicts: strings(data.conflicts),
      };
    case "run.stopped":
      return { type, seq, by: person(data.by) };
    default:
      return null;
  }
}
