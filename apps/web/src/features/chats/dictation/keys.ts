import type { DictationPhase } from "./dictation-machine";

/*
 * Dictation's key (docs/design.md, "Keyboard shortcuts on buttons"): ⌘⇧. on Mac, Ctrl Shift .
 * elsewhere. Beside Stop's ⌘., which it never matches (Shift must be up for Stop); nothing else in
 * the app or the desktop app's menus uses it, and browsers keep no default for it.
 */
export const DICTATION_SHORTCUT = "shift+mod+.";

const DICTATE = { label: "Dictate", key: DICTATION_SHORTCUT };
/** What the mic's tip says, with the key that does what a click there does. Esc isn't Stop's: it drops what was said. */
export const MIC_TIPS: Record<DictationPhase, { label: string; key: string | null }> = {
  idle: DICTATE,
  error: DICTATE,
  requesting: { label: "Cancel dictation", key: "escape" },
  recording: { label: "Stop dictating", key: DICTATION_SHORTCUT },
  transcribing: { label: "Transcribing… (Esc cancels)", key: null },
};
