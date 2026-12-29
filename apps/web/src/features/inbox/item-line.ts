import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { approvalLabel, approvalOutcome, approvalQuestion, goesOut, toolName } from "@/features/chats/approval-text";
import { firstName } from "@/features/chats/format";
import type { Approval } from "@/features/chats/run-types";
import { cardQuestion } from "@/features/plugins/format";
import { decisionOutcome } from "@/features/swarms/decision-card";
import { accessChatName, accessOutcome, type InboxAccessEntry } from "./access";
import type { InboxReview } from "./api";
import type { InboxLine, InboxLineContext } from "./rows";

/*
 * The Inbox's own items as lines: what an agent asks, who asks to join a chat, and a routine's
 * result to check. Every word comes from the item, so a line never says more than the app knows.
 */

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** Who asks: "Otterflo", "Claude Code", or on someone's own computer "Claude Code on Alex's Mac". */
export function askerName(approval: Pick<Approval, "run" | "agent">): string {
  if (approval.run) return agentDisplayName(approval.run.agent);
  const local = approval.agent;
  return local?.device ? `${local.name} on ${local.device}` : (local?.name ?? "An agent");
}

/** The agent alone, as sentences about it say it: "Claude Code waits 4 more minutes". */
export const agentNameOf = (approval: Pick<Approval, "run" | "agent">): string => (approval.run ? agentDisplayName(approval.run.agent) : (approval.agent?.name ?? "The agent"));

/** What a card asks, as the question on top of its row. */
export function approvalTitle(approval: Approval): string {
  if (approval.hidden) return approvalLabel(approval);
  if (approval.plan) return "Go ahead with this plan?";
  if (approval.plugin) return cardQuestion(approval.plugin, approvalQuestion(approval.title));
  const routine = toolName(approval.tool) === "create_routine" ? text(approval.input.name) : null;
  return routine ? `Start the routine “${routine}”?` : approvalQuestion(approval.title);
}

const WORDS: Readonly<Record<string, readonly [string, ColorIconName?]>> = {
  ask_person: ["Question"],
  ask_to_merge: ["Merge", "git"],
  git_push: ["Push", "git"],
  git_force_push: ["Force push", "git"],
  start_helpers: ["Subagents"],
  create_routine: ["Routine", "routines"],
  update_routine: ["Routine", "routines"],
  use_secret: ["Secret", "secret"],
  save_shared: ["Shared folder", "folder"],
  use_skill: ["Skill", "skill"],
  save_skill: ["Skill", "skill"],
  delete_skill: ["Skill", "skill"],
  update_chat: ["Chat", "chats"],
  delete_chat: ["Chat", "chats"],
  create_task: ["Task", "tasks"],
  update_task: ["Task", "tasks"],
  change_plugin_rules: ["Rules", "plugins"],
  shell: ["Command", "shell"],
  bash: ["Command", "shell"],
  webfetch: ["Web page", "globe"],
  generate_image: ["Image", "image"],
  write_file: ["File", "file"],
  write: ["File", "file"],
  edit: ["File", "file"],
  patch: ["File", "file"],
};

/** What a card is, in a word, for the top of its page. */
export function approvalWord(approval: Approval): { label: string; icon?: ColorIconName } {
  if (approval.plan) return { label: "Plan" };
  if (approval.plugin && !approval.hidden) {
    const { preview, ability } = approval.plugin;
    if (ability.id === "draft") return { label: "Draft", icon: "mail" };
    if (preview.kind === "email") return { label: "Email", icon: "mail" };
    if (preview.kind === "post") return { label: "Post", icon: "campaigns" };
    return preview.kind === "message" ? { label: "Message", icon: "chats" } : { label: "Change", icon: "plugins" };
  }
  const name = toolName(approval.tool);
  // A tool of an app can be called what one of Otterflo's is, and says nothing about it then.
  const [label, icon] = (goesOut(approval) && name !== "change_plugin_rules" ? undefined : WORDS[name]) ?? (name.startsWith("design_") ? ["Design", "designs" as const] : ["Approval"]);
  return { label, ...(icon ? { icon } : {}) };
}

/** What a write is once it is out: "Sent", "Saved", "Posted", else "Done". */
function outWord({ preview, ability }: NonNullable<Approval["plugin"]>): string {
  if (ability.id === "draft") return "Saved";
  return preview.kind === "post" ? "Posted" : preview.kind === "fields" ? "Done" : "Sent";
}

/** How an answered card ended. "Sent" only where the API says that it went out: a yes alone doesn't. */
export function approvalEnd(approval: Approval, viewerId: string): Pick<InboxLine, "note" | "tag"> {
  const by = approval.requestedFor;
  const who = by.userId === viewerId ? "You" : firstName(by.name) || "Someone";
  const message = text(approval.message);
  if (approval.plugin && !approval.hidden) {
    if (approval.status === "allowed") {
      switch (approval.outcome?.state) {
        case "sent":
          return { note: null, tag: { tone: "green", label: outWord(approval.plugin) } };
        case "sending":
          return { note: null, tag: { tone: "gray", label: "Sending" } };
        case "partly":
          return { note: null, tag: { tone: "red", label: "Partly sent" } };
        case "failed":
          // Said not to have gone out, somebody would send it twice.
          return { note: null, tag: { tone: "red", label: approval.outcome.unsure ? "May have gone out" : "Didn't go out" } };
        default:
          return { note: `${who} said yes` };
      }
    }
    if (approval.status === "denied") return { note: message ? `${who}: ${message}` : `${who} said not now` };
    if (approval.status === "expired") return { note: "No answer, so it didn't go out" };
    return { note: approval.plugin.replacedBy ? "A newer one took its place" : "It never went out" };
  }
  const tool = toolName(approval.tool);
  if (tool === "ask_person" && approval.status === "allowed" && message) return { note: `${who}: ${message}` };
  if (tool === "ask_person" || tool === "ask_to_merge") return { note: decisionOutcome(approval, by, viewerId) };
  return { note: approvalOutcome(approval, by, viewerId) };
}

/** The same on the card's own page, in whole sentences: what became of it, and since when. */
export interface ApprovalEnding {
  words: string;
  /** When it was answered, for a time after the words. Null when the words say it all. */
  at: string | null;
  note?: string | null;
  tone?: "good" | "bad";
}

export function approvalEnding(approval: Approval, viewerId: string): ApprovalEnding {
  const { note, tag } = approvalEnd(approval, viewerId);
  const by = approval.requestedFor;
  const who = by.userId === viewerId ? "You" : firstName(by.name) || "Someone";
  const message = text(approval.message);
  const at = approval.decidedAt;
  const tool = toolName(approval.tool);
  // A plan, a question and a merge end in words of their own.
  const own = Boolean(approval.plan) || tool === "ask_to_merge";
  if (approval.status === "allowed") {
    // What the server says went wrong is a whole sentence. "Sent" is only its own word for it.
    if (approval.plugin && !approval.hidden) return { words: `${who} said yes`, at, note: approval.outcome?.reason ?? tag?.label, tone: tag?.tone === "green" ? "good" : tag?.tone === "red" ? "bad" : undefined };
    if (tool === "ask_person") return { words: `${who} answered`, at, note: message };
    if (own && note) return { words: note, at };
    return { words: `${who} said yes`, at, note: approval.decision === "always_allow" ? `${agentNameOf(approval)} won't ask about this again.` : null };
  }
  if (approval.status === "denied" && !approval.plan) return { words: `${who} said no`, at, note: message && `“${message}”` };
  if (approval.status === "expired" && !approval.plugin && !own && note) return { words: note, at: null, note: `${agentNameOf(approval)} carried on without it.` };
  return { words: note ?? "This isn't waiting anymore", at: null };
}

/** An agent's card. `agent` is the agents list's entry, for its picture. */
export function approvalLine({ approval, agent }: { approval: Approval; agent: AgentLogoProps["agent"] }, { viewerId, handled, teamOf }: InboxLineContext): InboxLine {
  const { taskId = null, chatId = null, title = null } = approval.run ?? {};
  return {
    face: { agent },
    title: approvalTitle(approval),
    from: askerName(approval),
    // The task by its code too, which is how people call it.
    ...(handled ? approvalEnd(approval, viewerId) : { note: [taskId, title].filter(Boolean).join(" ") || null }),
    teamId: teamOf({ taskId, chatId }),
    chatId: taskId ? null : chatId,
  };
}

const ACCESS_WORD = { reply: "reply", view: "view" } as const;

/** Someone asks to join a chat, or said no when the person asked. */
export function accessLine(entry: InboxAccessEntry, { viewerId, handled, teamOf }: InboxLineContext): InboxLine {
  const { request, chat } = entry;
  // The chat's title is its creator's to read. Whoever answers for someone who left reads whose it is.
  const from = accessChatName(entry);
  const note = handled ? accessOutcome(entry, viewerId).text || null : null;
  if (entry.kind === "access_denied") {
    const { userId, name } = request.answeredBy?.name ? request.answeredBy : chat.creator;
    return { face: { person: { userId, name } }, title: `${name || "Someone"} said no to your request`, from, note };
  }
  return {
    face: { person: request.requester },
    title: `${request.requester.name} asks to ${ACCESS_WORD[request.access]}`,
    from,
    note,
    teamId: teamOf({ chatId: chat.id }),
    chatId: chat.title ? chat.id : null,
  };
}

/** A routine's result somebody was named to check. */
export function resultLine(review: InboxReview, { handled, teamOf }: InboxLineContext): InboxLine {
  const { taskId, routine } = review;
  return {
    face: { icon: "routines" },
    title: `Check ${routine?.name ?? review.title ?? "a result"}`,
    from: "Routines",
    note: handled ? (review.doneAt ? "You checked it" : "Done") : (routine?.lane ?? null),
    tag: !handled && routine?.late ? { tone: "red", label: "Late" } : null,
    teamId: teamOf({ routineId: routine?.id, taskId }),
  };
}
