import type { Approval } from "./run-types";
import { baseName } from "./format";
import { hiddenNames } from "./hidden-text";
import { planLabel, planOutcome } from "./plan";
import { startAlwaysAsks } from "@/features/swarms/start-rules";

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

/** The API's mark on an input it had to cut (contracts/agent-runs.md, "Approvals"). */
const cutInput = (input: unknown): boolean =>
  Boolean(input && typeof input === "object" && (input as { inputTruncated?: unknown }).inputTruncated === true);

/**
 * The API cut the input short: the card says so. The API marks the input itself
 * (`input.inputTruncated`), which `parseApproval` copies to `inputTruncated`; an approval that
 * didn't go through it counts too.
 */
export function inputWasCut(approval: Pick<Approval, "inputTruncated">): boolean {
  return approval.inputTruncated === true || cutInput((approval as { input?: unknown }).input);
}

/**
 * Allow is off when the person can't check what the agent would really send: the API cut the
 * input short, or the card is hidden from them (a shared chat). Deny always works.
 */
export function canAllow(approval: Pick<Approval, "inputTruncated">): boolean {
  return !inputWasCut(approval) && (approval as { hidden?: unknown }).hidden !== true;
}

/**
 * Cards that ask every time: a secret in a chat (`use_secret`, contracts/secrets.md, "Chats"), and
 * a write to an app account (`run_plugin_api`: its rules change only in the account's rules,
 * contracts/plugins.md).
 * They offer Allow once and Deny, never Always allow.
 */
// save_shared: a run that read its person's own account asks before saving its changes where others read them, for that run only.
const ASK_EVERY_TIME = new Set(["use_secret", "run_plugin_api", "save_shared"]);

/**
 * A run in Ask (contracts/agent-runs.md, "Ask"): every change asks, for the whole run. Its cards
 * never offer Always allow, which would stop that tool asking for the rest of the run.
 */
export function isAskRun(run: { permissionMode?: string | null } | null | undefined): boolean {
  return run?.permissionMode === "ask";
}

export function offersAlwaysAllow(
  approval: Pick<Approval, "tool"> & Partial<Pick<Approval, "input" | "start" | "estimate">>,
  /** The card's run, when the screen has it: a run in Ask offers Allow once and Deny only. */
  run?: { permissionMode?: string | null } | null,
): boolean {
  if (isAskRun(run)) return false;
  // A start of agents that carries the private-context or plan line asks every time too (features/swarms).
  return !ASK_EVERY_TIME.has(toolName(approval.tool)) && !startAlwaysAsks(approval);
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
  // The cut mark is the card's to say (`canAllow`), not part of the request.
  const { inputTruncated: _cut, ...input } = approval.input ?? {};
  const name = toolName(approval.tool);
  // A secret a chat run asks for: its name, and where it is set (contracts/secrets.md, "Chats").
  const secret = name === "use_secret" ? str(input.name) : null;
  if (secret) return `${secret}\n${str(input.scope) ? `Set for ${str(input.scope)}` : "Set for the whole workspace"}`;
  const command = str(input.command) ?? str(input.cmd);
  if (command) return command.trimEnd();
  const path = str(input.path) ?? str(input.file_path) ?? str(input.filePath);
  if (name === "write_file" || name === "write" || name === "edit" || name === "patch") {
    // A binary file sent as base64 shows as its name, size, type and hash, as the API words it
    // (contracts/agent-runs.md, "Files as base64"); text sent that way arrives as `content`.
    const content = str(input.content) ?? str(input.new_string) ?? str(input.patch) ?? str(input.contentBase64);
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

/**
 * What a list names an approval by: its question, a plan's first line ("Plan: …"), or for a card
 * hidden from the reader the folders and data sources it used.
 */
export function approvalLabel(approval: Pick<Approval, "title" | "hidden" | "sources" | "dataSources" | "plugins" | "plan">): string {
  if (approval.hidden) {
    const names = hiddenNames(approval.sources, approval.dataSources, approval.plugins);
    return `Hidden${names ? `: used ${names}` : ""}`;
  }
  if (approval.plan) return planLabel(approval.plan);
  return approvalQuestion(approval.title);
}

/** The card's question: "Save plan.md?". Titles that already end a sentence keep theirs. */
export function approvalQuestion(title: string): string {
  const trimmed = title.trim();
  return /[?.!…]$/.test(trimmed) ? trimmed : `${trimmed}?`;
}

/** How an answered approval ended, from the viewer's side: "You allowed once", "Expired", "Plan approved". */
export function approvalOutcome(
  approval: Pick<Approval, "status" | "decision" | "message" | "plan">,
  by: { userId: string; name: string } | null | undefined,
  viewerId: string,
): string {
  if (approval.plan) return planOutcome({ ...approval, plan: approval.plan });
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
