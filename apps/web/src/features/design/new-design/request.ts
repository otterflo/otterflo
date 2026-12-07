import { isLegacyDesignName } from "@otterflo/design";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import type { CreateTaskInput } from "@/features/tasks/types";
import { designStem } from "./names";

/*
 * What the New design dialog (W111) asks for besides the design: a design request (a task in
 * the folder's team Work, labeled `design`, with a reviewer and `design: <path>`), and an agent
 * that fills the design from files. Tracked, the agent gets the task; not tracked, it gets a
 * chat. Plain functions, so the dialog only wires them to the task and chat endpoints.
 */

/** The label design requests carry. */
export const DESIGN_LABEL = "design";

/** A file the agent fills the design from. */
export interface SourceFile {
  nodeId: string;
  name: string;
  /** Its workspace path. */
  path: string;
}

/**
 * `POST /v1/workspaces/:id/tasks` with the design request keys (contracts/design.md, "Design
 * requests"): `reviewer` (`user:<id>`) and `design` (the design folder's path).
 */
export type DesignRequestInput = CreateTaskInput & { reviewer?: string; design?: string };

/** The task's title: "Design social-posts". */
export function requestTitle(designName: string): string {
  return `Design ${designStem(designName) || "untitled"}`;
}

/** What the agent is asked, in the task's description or the chat's first message. */
export function fillInstruction(designPath: string, sources: readonly SourceFile[]): string {
  if (sources.length === 0) return `Fill the design ${designPath}.`;
  return `Fill the design ${designPath} from ${sources.map((file) => file.path).join(", ")}.`;
}

/** The task's description: the design, and the files to fill it from. */
export function requestDescription(designPath: string, sources: readonly SourceFile[]): string {
  const lines = [`Design: ${designPath}`];
  if (sources.length > 0) {
    lines.push("", "Fill it from:", ...sources.map((file) => `- ${file.path}`));
  }
  return `${lines.join("\n")}\n`;
}

export interface RequestPlan {
  teamId: string;
  designName: string;
  designPath: string;
  /** The reviewer's user id. */
  reviewerId: string | null;
  /** The agent that fills the design, when one does. */
  agent: { id: string; kind: "runner" | "assistant" } | null;
  sources: readonly SourceFile[];
}

/**
 * The task to make. An assistant (an MCP agent) is assigned the task here and picks it up the
 * next time it checks in; an agent that runs is started on the task once it exists, which
 * assigns it.
 */
export function requestTaskInput(plan: RequestPlan): DesignRequestInput {
  const filling = plan.agent !== null;
  return {
    teamId: plan.teamId,
    title: requestTitle(plan.designName),
    description: filling ? `${fillInstruction(plan.designPath, plan.sources)}\n\n${requestDescription(plan.designPath, plan.sources)}` : requestDescription(plan.designPath, plan.sources),
    status: "todo",
    labels: [DESIGN_LABEL],
    design: plan.designPath,
    ...(plan.reviewerId ? { reviewer: `user:${plan.reviewerId}` } : {}),
    ...(plan.agent?.kind === "assistant" ? { assignee: `agent:${plan.agent.id}` } : {}),
  };
}

/** The status a new design request lands in: In progress when an agent starts on it now. */
export function requestStatus(agent: RequestPlan["agent"]): TaskStatus {
  return agent?.kind === "runner" ? "in_progress" : "todo";
}

/**
 * The files a new design is filled from, before the person picks: the file open in the editor
 * when it sits in the design's folder, else the folder's newest page. At most one.
 */
export function suggestedSources(
  folderPath: string,
  files: ReadonlyArray<SourceFile & { updatedAt?: string | null }>,
  activeNodeId: string | null,
): SourceFile[] {
  const inFolder = files.filter((file) => parentPath(file.path).toLowerCase() === folderPath.toLowerCase() && !isLegacyDesignName(file.name));
  const active = activeNodeId ? inFolder.find((file) => file.nodeId === activeNodeId) : undefined;
  if (active) return [pick(active)];
  const pages = inFolder.filter((file) => /\.(md|markdown|txt)$/i.test(file.name));
  const newest = [...pages].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0];
  return newest ? [pick(newest)] : [];
}

function pick(file: SourceFile): SourceFile {
  return { nodeId: file.nodeId, name: file.name, path: file.path };
}

/** `/Marketing/Spring launch/plan.md` → `/Marketing/Spring launch`. */
export function parentPath(path: string): string {
  const cut = path.replace(/\/+$/, "").lastIndexOf("/");
  return cut <= 0 ? "/" : path.slice(0, cut);
}

/** `/Marketing/Spring launch` → `Marketing / Spring launch`: where the dialog says the design goes. */
export function folderTrail(folderPath: string): string {
  return folderPath
    .split("/")
    .filter(Boolean)
    .join(" / ");
}
