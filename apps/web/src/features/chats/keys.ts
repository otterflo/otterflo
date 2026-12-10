import { matchesShortcut, type ShortcutPlatform } from "@otterflo/ui/lib/shortcuts";
import type { ApprovalDecision } from "./run-types";

/*
 * Keys in the chat panel (docs/design.md, "Keyboard shortcuts on buttons"):
 * - The composer: ↵ sends, ⇧↵ adds a line, ⌘U uploads files from the computer. While the @ list
 *   is open, ↑ ↓ move, ↵ or ⇥ add the file, Esc closes the list.
 * - An approval card answers ⌘↵ (Allow once), ⌥⌘↵ (Always allow) and ⌘⌫ (Deny) while focus is
 *   inside it (the card is a shortcut scope). The person usually has the composer focused when
 *   a card arrives, so the panel passes those keys on to the card that waits for them, except
 *   ⌘⌫ while there is text to delete. A card whose input was cut short takes no Allow key.
 * - Stop (⌘.) is the Stop button's own shortcut, scoped to the page: the whole files workbench
 *   (editor and chat), or the Chats page.
 */

type KeyEventLike = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & {
  isComposing?: boolean;
};

export const APPROVAL_SHORTCUTS: Readonly<Record<ApprovalDecision, string>> = {
  allow_once: "mod+enter",
  always_allow: "alt+mod+enter",
  deny: "mod+backspace",
};

export const STOP_SHORTCUT = "mod+.";

/** Upload files from the computer, from the composer's text field (the "+" menu shows it). */
export const UPLOAD_SHORTCUT = "mod+u";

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
}

/** The answer a key gives the waiting approval from elsewhere in the chat panel, if any. */
export function approvalKeyDecision(event: KeyEventLike, context: ApprovalKeyContext): ApprovalDecision | null {
  if (context.inApprovalCard || event.isComposing) return null;
  const allowable = context.allowable ?? true;
  if (matchesShortcut(event, APPROVAL_SHORTCUTS.always_allow, context.platform)) return allowable && context.alwaysAllow !== false ? "always_allow" : null;
  if (matchesShortcut(event, APPROVAL_SHORTCUTS.allow_once, context.platform)) return allowable ? "allow_once" : null;
  if (matchesShortcut(event, APPROVAL_SHORTCUTS.deny, context.platform)) {
    // ⌘⌫ deletes to the start of the line while typing; it denies only from an empty field.
    return context.fieldText === null || context.fieldText === "" ? "deny" : null;
  }
  return null;
}

/** `queue`: ⌥↵ sends it as a follow-up while an agent works (./run-messages.ts). `upload`: ⌘U opens the file picker. */
export type ComposerKeyAction = "send" | "queue" | "upload" | "mention-next" | "mention-previous" | "mention-pick" | "mention-close";

/**
 * What a key in the composer's text field does; null leaves it to the field. `running`: an agent
 * works in the chat, so ⌥↵ queues; otherwise the field keeps ⌥↵ as it always had it.
 */
export function composerKeyAction(
  event: KeyEventLike,
  context: { mentionOpen: boolean; running?: boolean; platform?: ShortcutPlatform },
): ComposerKeyAction | null {
  if (event.isComposing) return null;
  if (matchesShortcut(event, UPLOAD_SHORTCUT, context.platform)) return "upload";
  const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  if (context.mentionOpen) {
    if (event.key === "ArrowDown" && plain) return "mention-next";
    if (event.key === "ArrowUp" && plain) return "mention-previous";
    if ((event.key === "Enter" || event.key === "Tab") && plain) return "mention-pick";
    if (event.key === "Escape") return "mention-close";
  }
  if (event.key === "Enter" && plain) return "send";
  if (context.running && event.key === "Enter" && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) return "queue";
  return null;
}
