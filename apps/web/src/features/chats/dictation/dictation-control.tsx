import type { JSX } from "react";

/*
 * Dictation in the composer: the mic and its menu. A stand-in
 * until dictation lands: it renders nothing, which is what the control does where no engine is
 * available, and the composer keeps its place beside Send.
 */

export interface DictationControlProps {
  /** Called with the transcript; the composer inserts it at the caret (with a space if needed). */
  onText: (text: string) => void;
  /** Off while sending is off. */
  disabled?: boolean;
  /** Recording state, so the composer can show it in the field and block Send while recording. */
  onStateChange?: (state: "idle" | "recording" | "transcribing") => void;
}

export function DictationControl(_props: DictationControlProps): JSX.Element | null {
  return null;
}
