import type { Message } from "@/lib/api/types";

/*
 * Reports as posts (contracts/agent-swarms.md, "A lead that stays"): when an agent a chat run
 * started ends a run while its lead goes on, Otterflo posts the run's report in the chat, and the
 * agents card folds each one under its agent's row. A report shows only to readers who could see
 * that agent's task and open what its run used; anyone else gets it hidden, with its team only, as
 * the agent's own row is. Plain data.
 */

export type ReportStatus = "finished" | "failed" | "stopped";

/** One run's report, as its reader may see it. */
export interface AgentReport {
  /** The message's id. */
  id: string;
  /** The agent's handle, its task's ID: `DEV-13`. */
  helper: string;
  /** The agent's run this reports on. */
  runId: string;
  status: ReportStatus;
  task: { id: string; title: string; team: string };
  /** What the run said: its summary, its error, or who stopped it. */
  text: string;
  at: string;
}

/** A report the reader can't see: only its team, as a hidden row says. */
export interface HiddenReport {
  id: string;
  hidden: true;
  team: string;
  at: string;
}

const STATUSES: readonly ReportStatus[] = ["finished", "failed", "stopped"];

/** Whether a chat message is a report (it never shows as the lead's own post). */
export function isReportMessage(message: Pick<Message, "source" | "report">): boolean {
  return message.source === "report" || Boolean(message.report);
}

/** A report message's facts, or null for any other message or one that isn't what the contract says. */
export function readReport(message: Message): AgentReport | HiddenReport | null {
  if (!isReportMessage(message)) return null;
  const report = message.report;
  if (message.hidden || !report || report.hidden) {
    const team = report && "team" in report && typeof report.team === "string" ? report.team : "";
    return { id: message.id, hidden: true, team, at: message.createdAt };
  }
  const status = STATUSES.find((each) => each === report.status);
  if (typeof report.helper !== "string" || !report.helper || typeof report.runId !== "string" || !status) return null;
  const task = report.task && typeof report.task === "object" ? report.task : null;
  return {
    id: message.id,
    helper: report.helper,
    runId: report.runId,
    status,
    task: { id: task?.id || report.helper, title: task?.title ?? "", team: task?.team ?? "" },
    text: message.content,
    at: message.createdAt,
  };
}

export function isHiddenReport(report: AgentReport | HiddenReport): report is HiddenReport {
  return (report as HiddenReport).hidden === true;
}

/** A lead's reports: each agent's, oldest first, by its handle, and how many are hidden from the reader. */
export interface LeadReports {
  byHelper: ReadonlyMap<string, readonly AgentReport[]>;
  hidden: number;
}

export const NO_REPORTS: LeadReports = { byHelper: new Map(), hidden: 0 };

const time = (iso: string) => {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
};

/** The reports among a run's messages, each once (by its run), oldest first. */
export function leadReports(messages: readonly Message[] | null | undefined): LeadReports {
  if (!messages?.length) return NO_REPORTS;
  const byHelper = new Map<string, AgentReport[]>();
  const seen = new Set<string>();
  let hidden = 0;
  for (const message of [...messages].sort((a, b) => time(a.createdAt) - time(b.createdAt))) {
    const report = readReport(message);
    if (!report) continue;
    if (isHiddenReport(report)) {
      hidden += 1;
      continue;
    }
    if (seen.has(report.runId)) continue;
    seen.add(report.runId);
    byHelper.set(report.helper, [...(byHelper.get(report.helper) ?? []), report]);
  }
  return byHelper.size || hidden ? { byHelper, hidden } : NO_REPORTS;
}

/** "Finished", "Failed", "Stopped". */
export function reportStatusWord(status: ReportStatus): string {
  return status === "finished" ? "Finished" : status === "failed" ? "Failed" : "Stopped";
}

/** A report's line above its words: "Report", or "Run 2 · Failed" when the agent ran more than once or it didn't finish. */
export function reportHeading(report: Pick<AgentReport, "status">, index: number, count: number): string {
  const parts = [count > 1 ? `Run ${index + 1}` : "Report"];
  if (report.status !== "finished") parts.push(reportStatusWord(report.status));
  return parts.join(" · ");
}

/** The row's report button: "Show its report", "Hide its 2 reports". */
export function reportToggleLabel(open: boolean, count: number): string {
  return `${open ? "Hide" : "Show"} its ${count === 1 ? "report" : `${count} reports`}`;
}

/** The card's note about reports the reader can't see: "1 report is hidden from you". */
export function hiddenReportsText(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? "1 report is hidden from you" : `${count} reports are hidden from you`;
}

/** How many agents' ends a lead's events tell of: when it grows, a new report may be in the chat. */
export function endedCount(rows: ReadonlyArray<{ state: string | null }>): number {
  return rows.filter((row) => row.state === "finished" || row.state === "failed" || row.state === "stopped").length;
}

/**
 * Posts split around the agents card: those from before its first agent started (`SwarmLive`'s
 * `startedAt`), and those after, so the lead's reply after a wake reads below the reports.
 */
export function splitAroundAgents<T extends { createdAt: string }>(posts: readonly T[], startedAt: number | null): { before: T[]; after: T[] } {
  if (startedAt === null) return { before: [...posts], after: [] };
  const before: T[] = [];
  const after: T[] = [];
  for (const post of posts) (time(post.createdAt) > startedAt ? after : before).push(post);
  return { before, after };
}

/** Whether a step's tool is `start_helpers`, however its agent named Otterflo's tool (`mcp__otterflo__start_helpers`). */
export function isStartStep(tool: { name: string } | null | undefined): boolean {
  const name = tool?.name ?? "";
  return name === "start_helpers" || name.endsWith("__start_helpers") || name.endsWith(":start_helpers");
}

type PieceStep = { tool: { name: string } | null };
type PieceItem = { kind: string; step?: PieceStep; steps?: readonly PieceStep[] };

/**
 * Where a run without posts shows its agents card: after the work line whose steps first started
 * agents, so the lead's words after a wake read below the reports. -1 when no line says (the card
 * then goes last, as before).
 */
export function startPieceIndex(pieces: ReadonlyArray<{ kind: string; line?: { items: readonly PieceItem[] } }>): number {
  return pieces.findIndex((piece) => {
    if (piece.kind !== "work" || !piece.line) return false;
    return piece.line.items.some((item) => (item.step ? isStartStep(item.step.tool) : (item.steps ?? []).some((step) => isStartStep(step.tool))));
  });
}
