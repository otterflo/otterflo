import { isArtboardId } from "@otterflo/design";
import { shownWhole } from "@/features/plugins/card-calls";
import { startAlwaysAsks } from "@/features/swarms/start-rules";
import { baseName, timeLeft, untilTime } from "./format";
import { hiddenNames } from "./hidden-text";
import { planLabel, planOutcome } from "./plan";
import type { Approval } from "./run-types";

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
 * input short, or the card is hidden from them (a shared chat). A write card shows its calls, not
 * that input, so there it is the calls that must have come whole. Deny always works.
 */
export function canAllow(approval: Pick<Approval, "inputTruncated"> & { plugin?: Approval["plugin"] }): boolean {
  const whole = approval.plugin ? shownWhole(approval.plugin) : !inputWasCut(approval);
  return whole && (approval as { hidden?: unknown }).hidden !== true;
}

/** An agent's call that lets agents do more with an app account, for everyone who can use it. */
const CHANGE_RULES = "change_plugin_rules";

/**
 * Cards that ask every time: a secret in a chat (`use_secret`, contracts/secrets.md, "Chats"),
 * a write to an app account (`run_plugin_api`: its rules change only in the account's rules,
 * contracts/plugins.md), and a change of those rules.
 * They offer Allow once and Deny, never Always allow.
 */
// save_shared: a run that read its person's own account asks before saving its changes where others read them, for that run only.
const ASK_EVERY_TIME = new Set(["use_secret", "run_plugin_api", "save_shared", CHANGE_RULES]);

/** A design tool's call that deletes a whole artboard: its id among the layers' (contracts/design.md, "Agents: the design tools"). */
const deletesArtboard = (tool: string, input: Record<string, unknown> | undefined): boolean =>
  toolName(tool) === "design_delete_nodes" && Array.isArray(input?.oids) && input.oids.some(isArtboardId);

/**
 * A run in Ask (contracts/agent-runs.md, "Ask"): every change asks, for the whole run. Its cards
 * never offer Always allow, which would stop that tool asking for the rest of the run.
 */
export function isAskRun(run: { permissionMode?: string | null } | null | undefined): boolean {
  return run?.permissionMode === "ask";
}

export function offersAlwaysAllow(
  approval: Pick<Approval, "tool"> & Partial<Pick<Approval, "input" | "start" | "estimate" | "routine">>,
  /** The card's run, when the screen has it: a run in Ask offers Allow once and Deny only. */
  run?: { permissionMode?: string | null } | null,
): boolean {
  if (isAskRun(run)) return false;
  // More for a routine, or a whole artboard gone: a yes is for this one.
  if (approval.routine || deletesArtboard(approval.tool, approval.input)) return false;
  // A push that rewrites the branch is asked about each time, whatever was answered before.
  if (toolName(approval.tool) === "git_push" && approval.input?.forced === true) return false;
  // A start of agents that carries the private-context or plan line asks every time too (features/swarms).
  return !ASK_EVERY_TIME.has(toolName(approval.tool)) && !startAlwaysAsks(approval);
}

/**
 * The card would send, post or change something in an app account (contracts/plugins.md, "Write
 * cards"). `run_plugin_api` counts even where the API sent nothing of it to show.
 */
export function writesToAnApp(approval: Pick<Approval, "tool"> & Partial<Pick<Approval, "plugin">>): boolean {
  return Boolean(approval.plugin) || toolName(approval.tool) === "run_plugin_api";
}

/**
 * How the desktop app says that a tool is from an app the person gave their own agent, such as
 * Gmail or Linear (`details` in mac_runs/rules.rs). Its card is a plain one with nothing else to
 * tell it by: a tool of such an app can be called what one of Otterflo's is.
 */
const OWN_APP = /^It uses \S+ on \S+, one of your .+'s MCP servers\./;
/** What follows it on such an app's first read where others read along (mac_runs/run.rs). */
const OWN_APP_READ = / Always allow covers everything that only reads in \S+, here\.$/;

/**
 * Otterflo's own card for what agents may do with an app account (contracts/plugins.md, "Asked for in a chat"): `details` has
 * a line for each rule, as it is and as it would be (`RuleChanges` in ./approval-input.tsx). A tool of another server or app
 * that is called the same is a card like any other.
 */
export function changesRules(approval: Pick<Approval, "tool"> & Partial<Pick<Approval, "details">>): boolean {
  return [CHANGE_RULES, `otterflo:${CHANGE_RULES}`].includes(approval.tool) && !OWN_APP.test(approval.details ?? "");
}

/**
 * A yes sends, posts or changes something in an app, a workspace's or the person's own, or lets every
 * agent do so from now on, and nobody gets that back. Only keys inside the card answer it (./keys.ts),
 * no click does right after it came (./card-clicks.ts), and Home offers no yes, since it doesn't show
 * what goes out.
 */
export function goesOut(approval: Pick<Approval, "tool"> & Partial<Pick<Approval, "plugin" | "details">>): boolean {
  const details = approval.details ?? "";
  return writesToAnApp(approval) || changesRules(approval) || (OWN_APP.test(details) && !OWN_APP_READ.test(details));
}

/**
 * How long an open card waits. An agent waits some minutes for the answer, then carries on
 * without it. A write to an app account stays open after that, for a day, and a yes still sends
 * it (contracts/plugins.md, "Waiting actions"); one too big to keep ends with its agent's wait.
 */
export function waitLine(approval: Pick<Approval, "tool" | "expiresAt" | "plugin">, agentName: string, now: number): string {
  if (!approval.expiresAt) return `${agentName} waits until you answer`;
  const left = timeLeft(approval.expiresAt, now);
  if (!left) return "Nobody answered in time";
  if (writesToAnApp(approval) && !approval.plugin?.tooBig) return `Waits until ${untilTime(approval.expiresAt, new Date(now))}`;
  const minutes = Math.ceil(left.ms / 60_000);
  return `${agentName} waits ${minutes === 1 ? "1 more minute" : `${minutes} more minutes`}, then carries on without it`;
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
 * The box shows its first lines (`previewLines`) until the person opens it all. What goes out
 * through an app shows every field (`whole`): the short forms are for Otterflo's tools and the
 * agent's own, and an app's tool or field can be called the same.
 */
export function approvalInputText(approval: Pick<Approval, "tool" | "input"> & Partial<Pick<Approval, "plugin" | "details">>, whole = goesOut(approval)): string | null {
  // The cut mark is the card's to say (`canAllow`), not part of the request.
  const { inputTruncated: _cut, ...input } = approval.input ?? {};
  if (whole) return everyField(input);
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
  return everyField(input);
}

function everyField(input: Record<string, unknown>): string | null {
  if (Object.keys(input).length === 0) return null;
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return null;
  }
}

/**
 * Where the call would act, after "<agent> › your access ›": the team folder of a workspace path
 * ("Marketing"), or the agent's sandbox for its own tools. A call to an app acts in neither.
 */
export function approvalPlace(approval: Pick<Approval, "tool" | "input"> & Partial<Pick<Approval, "plugin" | "details">>): string | null {
  if (goesOut(approval)) return null;
  if (isSandboxTool(approval.tool)) return "in its sandbox";
  const path = str(approval.input?.path);
  if (!path?.startsWith("/")) return null;
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0]! : `${parts[0]} / ${baseName(path)}`;
}

/**
 * What a yes does, in the server's own sentence: "It runs on Alex’s Mac, in the run's folder, as you."
 * Null when it only says the title again ("Otterflo wants to use Web fetch.").
 */
export function approvalNote(approval: Pick<Approval, "tool" | "title" | "input" | "details"> & Partial<Pick<Approval, "plugin">>): string | null {
  const said = approval.details.trim();
  if (!said) {
    const place = approvalPlace(approval);
    return place ? `${place.charAt(0).toUpperCase()}${place.slice(1)}` : null;
  }
  return said.endsWith(` wants to use ${approval.title.trim()}.`) ? null : said;
}

/** One rule a card would change: "Post and reply", from "Ask first" to "Always allow". */
export interface RuleChange {
  label: string;
  from: string;
  to: string;
}

/** What a card of `changesRules` says, line by line: the rules, then for whom they hold. */
export function ruleChanges(details: string): { rules: RuleChange[]; rest: string[] } {
  const rules: RuleChange[] = [];
  const rest: string[] = [];
  for (const line of details.split("\n").map((text) => text.trim()).filter(Boolean)) {
    const [, label, from, to] = /^(.+): (.+?) → (.+)$/.exec(line) ?? [];
    if (label && from && to) rules.push({ label, from, to });
    else rest.push(line);
  }
  return { rules, rest };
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
  approval: Pick<Approval, "status" | "decision" | "message" | "plan" | "plugin">,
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
      return approval.plugin?.replacedBy ? "A newer one took its place" : "The run ended first";
    default:
      return "";
  }
}
