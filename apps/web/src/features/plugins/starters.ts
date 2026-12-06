/*
 * Starter routines from a plugin's triggers (W142b's "Start a routine"; contracts/plugins.md, "A
 * plugin's page"). Use saves one paused in the team folder picked, to review and start (Q4).
 * Plain functions, tested on their own.
 */
import type { CreateRoutineInput } from "@/features/routines/types";
import type { AccountTrigger } from "./types";

export type StarterIcon = "mail" | "reply" | "comment" | "check";

export interface Starter {
  id: string;
  name: string;
  /** The trigger, in W152's words: "An email arrives". */
  when: string;
  icon: StarterIcon;
  /** What the agent leaves: "A draft", "Pushed fix". */
  makes: string;
  instruction: string;
  trigger: StarterTrigger;
}

/** The routine trigger a starter makes: a mailbox's event, or GitHub's on a task's pull request. */
export type StarterTrigger =
  | { kind: "plugin"; event: "email.received" | "email.reply" }
  | { kind: "github"; on: Array<"pull_request.comment" | "check.failed"> };

const MAIL: readonly Starter[] = [
  {
    id: "mail-draft-replies",
    name: "Draft a reply to each new email",
    when: "An email arrives",
    icon: "mail",
    makes: "A draft",
    instruction: "Read the new email and write a reply as a draft in this mailbox, for a person to check and send. Don't send it.",
    trigger: { kind: "plugin", event: "email.received" },
  },
  {
    id: "mail-sort",
    name: "Sort new email into folders",
    when: "An email arrives",
    icon: "mail",
    makes: "Filed email",
    instruction: "Read the new email and move it into the folder it belongs in, such as Receipts, Newsletters or Customers. Leave anything you aren't sure about in the inbox.",
    trigger: { kind: "plugin", event: "email.received" },
  },
  {
    id: "mail-follow-up",
    name: "Follow up on replies",
    when: "A reply arrives",
    icon: "reply",
    makes: "A note in chat",
    instruction: "Read the reply to the email this mailbox sent. Say in this routine's chat what it asks for and what to do next.",
    trigger: { kind: "plugin", event: "email.reply" },
  },
];

const GITHUB: readonly Starter[] = [
  {
    id: "github-review-comments",
    name: "Answer review comments",
    when: "A comment on a task's pull request",
    icon: "comment",
    makes: "A pushed change",
    instruction: "Read the new comment on the task's pull request. Make the change it asks for, push it, and reply on the pull request with what you changed.",
    trigger: { kind: "github", on: ["pull_request.comment"] },
  },
  {
    id: "github-failing-checks",
    name: "Fix failing checks",
    when: "A check fails",
    icon: "check",
    makes: "A pushed fix",
    instruction: "Read the failed check on the task's pull request, fix what made it fail, and push the fix.",
    trigger: { kind: "github", on: ["check.failed"] },
  },
];

/**
 * A plugin's starters: an account's, for the events it can start a routine on (a mailbox through
 * the connect service); GitHub's; none for a plugin without triggers.
 */
export function startersFor(plugin: { kind: "account" | "github" | "database"; triggers?: readonly Pick<AccountTrigger, "event">[] }): Starter[] {
  if (plugin.kind === "github") return [...GITHUB];
  if (plugin.kind !== "account") return [];
  const events = new Set((plugin.triggers ?? []).map((trigger) => trigger.event));
  return MAIL.filter((starter) => starter.trigger.kind === "plugin" && events.has(starter.trigger.event));
}

/** What `POST …/routines` takes for a starter, in a team folder; an account's starter names the account. */
export function starterRoutine(starter: Starter, place: { teamId: string; accountId?: string | null }): CreateRoutineInput {
  const trigger =
    starter.trigger.kind === "plugin"
      ? { kind: "plugin" as const, accountId: place.accountId ?? "", event: starter.trigger.event, conditions: [] }
      : // The routines screens' types know no GitHub trigger yet; the API takes it (contracts/routines.md, "GitHub").
        ({ kind: "github", on: starter.trigger.on } as unknown as CreateRoutineInput["triggers"][number]);
  return { name: starter.name, folder: { teamId: place.teamId }, instruction: starter.instruction, action: { kind: "chat" }, triggers: [trigger] };
}
