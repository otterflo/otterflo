import { composing } from "@otterflo/ui/lib/composing";
import { isEditableTarget, matchesShortcut, type ShortcutPlatform } from "@otterflo/ui/lib/shortcuts";
import { canAllow, goesOut, offersAlwaysAllow } from "./approval-text";
import type { Approval, ApprovalDecision } from "./run-types";

/*
 * Keys in the chat panel (docs/design.md, "Keyboard shortcuts on buttons"):
 * - The composer: ↵ sends, ⇧↵ adds a line, ⌘U uploads files from the computer. While the @ list
 *   is open, ↑ ↓ move, ↵ or ⇥ add the file, Esc closes the list. With words in it, ⌘↵ sends too.
 *   Esc in an empty box takes away what the next message is about.
 * - An approval card answers ⌘↵ (Allow once), ⌥⌘↵ (Always allow) and ⌘⌫ (Deny) while focus is
 *   inside it (the card is a shortcut scope). The person usually has the composer focused when
 *   a card arrives, so the panel passes those keys on to the card that waits for them, but only
 *   while the composer is empty: with a message in it, or on its way, they are about the message.
 *   Nor is a key held down, taken by an input method, pressed in a dialog or another field, or
 *   pressed as a card arrives or right after one was answered. A card whose input was cut short
 *   takes no Allow key.
 * - A card for something that goes out through an app (an email, a post) takes keys only inside
 *   it: nobody gets that back, so the person's eyes and focus have to be on it.
 * - Stop (⌘.) works from anywhere on the page while the chat is on screen: with the focus in the
 *   chat the Stop button's own shortcut takes it, elsewhere ./beside/keys.ts hears it.
 */

type KeyEventLike = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & {
  isComposing?: boolean;
  repeat?: boolean;
  keyCode?: number;
};

export const APPROVAL_SHORTCUTS: Readonly<Record<ApprovalDecision, string>> = {
  allow_once: "mod+enter",
  always_allow: "alt+mod+enter",
  deny: "mod+backspace",
};

export const STOP_SHORTCUT = "mod+.";

/** Upload files from the computer, from the composer's text field (the "+" menu shows it). */
export const UPLOAD_SHORTCUT = "mod+u";

/** How long the same cards wait, and the composer is empty, before a key from outside a card answers one. */
export const READ_FIRST_MS = 1_000;

/** The cards that wait, by their ids, and since when they are these. */
export interface CardsStanding {
  ids: string;
  since: number;
}

/**
 * The time to read starts again whenever a card comes or goes: once one is answered the keys are
 * for the next, however long that one has been on screen, and a second ⌘↵ would answer it too.
 */
export const cardsStanding = (before: CardsStanding, ids: string, now: number): CardsStanding => (ids === before.ids ? before : { ids, since: now });

export interface ApprovalKeyContext {
  /** The key came from inside an approval card, whose own buttons answer it. */
  inApprovalCard: boolean;
  /** The text of the focused field, or null when focus isn't in a text field. */
  fieldText: string | null;
  platform: ShortcutPlatform;
  /** False when the card's input was cut short (`canAllow`): only Deny answers it. */
  allowable?: boolean;
  /** False when the card offers no Always allow (`offersAlwaysAllow`: a run in Ask, a card that asks every time). */
  alwaysAllow?: boolean;
  /** The composer holds a message, or one is on its way from it (./composer.tsx), wherever the focus is. */
  writing?: boolean;
  /** The card would send, post or change something in an app (`goesOut`): only keys inside it answer it. */
  ownKeysOnly?: boolean;
  /** How long the same cards have waited (`cardsStanding`) and the composer was empty: less than READ_FIRST_MS, and the key was for something else. */
  waitedMs?: number;
}

/**
 * Whether a key pressed on `target` may be for the card that waits. React passes on keys from the
 * dialogs and menus a chat opens, though they are drawn outside it; a field other than the
 * composer's (the chat's name) has its own use for them; and ⌘↵ on a link opens it in a new tab.
 */
export function mayAnswerCard(target: Element, chat: Element): boolean {
  if (!chat.contains(target) || target.closest("a[href]")) return false;
  return !isEditableTarget(target) || target.hasAttribute("data-message-box");
}

/** The answer a key gives the waiting approval from elsewhere in the chat panel, if any. */
export function approvalKeyDecision(event: KeyEventLike, context: ApprovalKeyContext): ApprovalDecision | null {
  if (context.inApprovalCard || context.ownKeysOnly || composing(event)) return null;
  // Held down, or pressed before anyone could read the card: it was for what came before.
  if (event.repeat || (context.waitedMs ?? READ_FIRST_MS) < READ_FIRST_MS) return null;
  // With words in the field ⌘↵ sends them and ⌘⌫ deletes to the start of the line: neither is an answer.
  if (context.writing || context.fieldText) return null;
  const allowable = context.allowable ?? true;
  if (matchesShortcut(event, APPROVAL_SHORTCUTS.always_allow, context.platform)) return allowable && context.alwaysAllow !== false ? "always_allow" : null;
  if (matchesShortcut(event, APPROVAL_SHORTCUTS.allow_once, context.platform)) return allowable ? "allow_once" : null;
  if (matchesShortcut(event, APPROVAL_SHORTCUTS.deny, context.platform)) return "deny";
  return null;
}

/** A key pressed in a chat while a card waits for this person: which card, and what else the key could have been for. */
export interface ChatKeyContext {
  approval: Approval;
  /** The card's run: one in Ask offers no Always allow. */
  run: { permissionMode?: string | null } | null;
  target: Element;
  /** The chat's own element. */
  chat: Element;
  platform: ShortcutPlatform;
  /** Whether the composer holds a message, or one is on its way from it, and until when. */
  writing: { now: boolean; until: number };
  standing: CardsStanding;
}

/** The answer a key pressed anywhere in the chat gives the card that waits, if any. */
export function chatKeyDecision(event: KeyEventLike & { timeStamp: number }, { approval, run, target, chat, platform, writing, standing }: ChatKeyContext): ApprovalDecision | null {
  if (!mayAnswerCard(target, chat)) return null;
  return approvalKeyDecision(event, {
    inApprovalCard: target.closest("[data-approval-card]") !== null,
    fieldText: isEditableTarget(target) ? ((target as HTMLInputElement | HTMLTextAreaElement).value ?? "") : null,
    platform,
    // An input the API cut short can't be allowed: the person hasn't seen all of it.
    allowable: canAllow(approval),
    // Nor always allowed where the card doesn't offer it: a run in Ask, a card that asks every time.
    alwaysAllow: offersAlwaysAllow(approval, run),
    writing: writing.now,
    waitedMs: event.timeStamp - Math.max(standing.since, writing.until),
    // An email or a post goes out for good, and its edits live in its card: only the card answers it.
    ownKeysOnly: goesOut(approval),
  });
}

/** `queue`: ⌥↵ sends it as a follow-up while an agent works (./run-messages.ts). `upload`: ⌘U opens the file picker. */
export type ComposerKeyAction = "send" | "queue" | "upload" | "mention-next" | "mention-previous" | "mention-pick" | "mention-close";

/**
 * What a key in the composer's text field does; null leaves it to the field. `running`: an agent
 * works in the chat, so ⌥↵ queues; otherwise the field keeps ⌥↵ as it always had it. `hasText`:
 * ⌘↵ does what ↵ does, so words meant for the agent never answer a card; an empty field lets it by.
 */
export function composerKeyAction(
  event: KeyEventLike,
  context: { mentionOpen: boolean; running?: boolean; platform?: ShortcutPlatform; hasText?: boolean },
): ComposerKeyAction | null {
  if (composing(event)) return null;
  if (matchesShortcut(event, UPLOAD_SHORTCUT, context.platform)) return "upload";
  const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  const enter = (event.key === "Enter" && plain) || (Boolean(context.hasText) && matchesShortcut(event, APPROVAL_SHORTCUTS.allow_once, context.platform));
  if (context.mentionOpen) {
    if (event.key === "ArrowDown" && plain) return "mention-next";
    if (event.key === "ArrowUp" && plain) return "mention-previous";
    if (enter || (event.key === "Tab" && plain)) return "mention-pick";
    if (event.key === "Escape") return "mention-close";
  }
  if (enter) return "send";
  if (context.running && event.key === "Enter" && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) return "queue";
  return null;
}

/** Esc takes away what the next message is about, but only from an empty box: with words in it the key is left alone. */
export function clearsAbout(event: KeyEventLike, { about, empty }: { about: boolean; empty: boolean }): boolean {
  if (!about || !empty || composing(event) || event.repeat) return false;
  return event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

/**
 * What a key pressed in the message box does, or null to leave it alone. `from`: its text field, one
 * of its buttons, or a menu of its, which React passes on though it is drawn elsewhere on the page.
 */
export function boxKeyAction(
  event: KeyEventLike,
  { from, about, empty, ...field }: { from: "field" | "button" | "menu"; mentionOpen: boolean; running: boolean; platform: ShortcutPlatform; hasText: boolean; about: boolean; empty: boolean },
): ComposerKeyAction | "clear-about" | null {
  if (from === "menu") return null;
  const action = composerKeyAction(event, field);
  // From a button only ⌘↵ sends: Enter is that button's own.
  if (from === "button") return action === "send" && (event.metaKey || event.ctrlKey) ? "send" : null;
  return action ?? (clearsAbout(event, { about, empty }) ? "clear-about" : null);
}
