import type { Approval } from "./run-types";
import { baseName } from "./format";

/*
 * What an approval card shows about the call it holds: the request itself in a mono box (a
 * command, paths, or the input), where it would act, and how it ended.
 */

const SANDBOX_TOOLS = new Set(["shell", "bash", "edit", "write", "patch", "read", "glob", "grep", "skill", "webfetch"]);
/** Lines the mono box shows before "Show full input". */
export const PREVIEW_LINES = 12;

const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

/** The first `max` lines of the request, and how many more there are. */
export function previewLines(text: string, max = PREVIEW_LINES): { text: string; more: number } {
  const lines = text.trimEnd().split("\n");
  if (lines.length <= max) return { text: lines.join("\n"), more: 0 };
  return { text: lines.slice(0, max).join("\n"), more: lines.length - max };
}

/**
 * Allow is off when the API cut the input short: the person can't check what the agent would
 * really send. Deny always works.
 */
export function canAllow(approval: Pick<Approval, "inputTruncated">): boolean {
  return approval.inputTruncated !== true;
}

/** The tool's rule key without a server prefix: `otterflo:write_file` → `write_file`. */
export function toolName(tool: string): string {
  const colon = tool.lastIndexOf(":");
  return colon === -1 ? tool : tool.slice(colon + 1);
}

export function isSandboxTool(tool: string): boolean {
  return SANDBOX_TOOLS.has(toolName(tool));
}

/**
 * The whole request in plain text for the mono box, or null when there is nothing worth showing.
 * The box shows its first lines (`previewLines`) until the person opens it all.
 */
export function approvalInputText(approval: Pick<Approval, "tool" | "input">): string | null {
  const input = approval.input ?? {};
  const name = toolName(approval.tool);
  const command = str(input.command) ?? str(input.cmd);
  if (command) return command.trimEnd();
  const path = str(input.path) ?? str(input.file_path) ?? str(input.filePath);
  if (name === "write_file" || name === "write" || name === "edit" || name === "patch") {
    const content = str(input.content) ?? str(input.new_string) ?? str(input.patch);
    if (path && content) return `${path}\n\n${content}`.trimEnd();
    if (path) return path;
  }
  if (name === "restore_version" && path) return `${path} · version ${String(input.version ?? "?")}`;
  const paths = Array.isArray(input.paths) ? input.paths.filter((item): item is string => typeof item === "string") : [];
  if (paths.length) return paths.join("\n");
  if (path && Object.keys(input).length === 1) return path;
  const url = str(input.url);
  if (url && Object.keys(input).length <= 2) return url;
  const keys = Object.keys(input);
  if (keys.length === 0) return null;
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return null;
  }
}

/**
 * Where the call would act, after "<agent> › your access ›": the team folder of a workspace path
 * ("Marketing"), or the agent's sandbox for its own tools.
 */
export function approvalPlace(approval: Pick<Approval, "tool" | "input">): string | null {
  if (isSandboxTool(approval.tool)) return "in its sandbox";
  const path = str(approval.input?.path);
  if (!path?.startsWith("/")) return null;
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0]! : `${parts[0]} / ${baseName(path)}`;
}

/** The card's question: "Save plan.md?". Titles that already end a sentence keep theirs. */
export function approvalQuestion(title: string): string {
  const trimmed = title.trim();
  return /[?.!…]$/.test(trimmed) ? trimmed : `${trimmed}?`;
}

/** How an answered approval ended, from the viewer's side: "You allowed once", "Expired". */
export function approvalOutcome(
  approval: Pick<Approval, "status" | "decision" | "message">,
  by: { userId: string; name: string } | null | undefined,
  viewerId: string,
): string {
  const who = !by ? null : by.userId === viewerId ? "You" : by.name.split(/\s+/)[0];
  switch (approval.status) {
    case "allowed":
      if (approval.decision === "always_allow") return who ? `${who} always allowed` : "Always allowed";
      return who ? `${who} allowed once` : "Allowed once";
    case "denied": {
      const base = who ? `${who} denied it` : "Denied";
      return approval.message ? `${base}: ${approval.message}` : base;
    }
    case "expired":
      return "Nobody answered in time";
    case "canceled":
      return "The run ended first";
    default:
      return "";
  }
}
