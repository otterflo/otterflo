/*
 * Dictation's problems in plain words (contracts/product-api.md, "Dictation"), for the small
 * popover by the mic: from the browser's media and speech errors, and from the API's answers.
 */

export type DictationErrorKind = "no_microphone" | "permission_denied" | "microphone_busy" | "nothing_heard" | "too_large" | "unavailable" | "refused" | "failed";

export interface DictationError {
  kind: DictationErrorKind;
  /** A short heading: "Microphone blocked". */
  title: string;
  /** What happened and what to do. */
  message: string;
}

/** Where dictation runs, for how to allow the microphone: a browser, or the desktop app on its system. */
export type DictationPlace = "browser" | "mac-app" | "desktop-app";

const NO_MICROPHONE: DictationError = {
  kind: "no_microphone",
  title: "No microphone",
  message: "No microphone was found. Plug one in or pick another in the menu.",
};

const BUSY: DictationError = {
  kind: "microphone_busy",
  title: "Microphone in use",
  message: "The microphone couldn't be started. Another app may be using it: close it, or pick another microphone in the menu.",
};

function allowWords(place: DictationPlace): string {
  if (place === "mac-app") return "To allow it, open System Settings › Privacy & Security › Microphone, turn on Otterflo, then try again.";
  if (place === "desktop-app") return "To allow it, turn on microphone access for Otterflo in your system's privacy settings, then try again.";
  return "To allow it, click the site settings icon at the left of the address bar, set Microphone to Allow, then try again.";
}

export function permissionDenied(place: DictationPlace): DictationError {
  return { kind: "permission_denied", title: "Microphone blocked", message: `Otterflo isn't allowed to use your microphone. ${allowWords(place)}` };
}

export const NOTHING_HEARD: DictationError = {
  kind: "nothing_heard",
  title: "Nothing heard",
  message: "Nothing was heard. Check that the right microphone is picked and that it isn't muted, then try again.",
};

export const FAILED: DictationError = {
  kind: "failed",
  title: "Transcription failed",
  message: "The recording couldn't be turned into text. Try again.",
};

/** Not an error: said once a dictation stopped itself at its longest, beside its text. */
export function stoppedAtMaxNotice(maxSeconds: number): DictationError {
  const minutes = Math.round(maxSeconds / 60);
  return {
    kind: "too_large",
    title: "Stopped at the limit",
    message: `Dictation stops after ${minutes === 1 ? "1 minute" : `${minutes} minutes`}. What you said up to then was transcribed.`,
  };
}

/** An error from `getUserMedia` or `MediaRecorder`, by its DOMException name. */
export function errorFromMedia(error: unknown, place: DictationPlace): DictationError {
  const name = error && typeof error === "object" && "name" in error ? String((error as { name: unknown }).name) : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return permissionDenied(place);
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return NO_MICROPHONE;
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return BUSY;
    default:
      if (typeof navigator !== "undefined" && !navigator.mediaDevices?.getUserMedia) {
        return { kind: "unavailable", title: "Dictation unavailable", message: "This browser can't record audio here. Open Otterflo over https, or in another browser." };
      }
      return { ...FAILED, title: "Recording failed", message: "The microphone couldn't be started. Try again, or pick another microphone in the menu." };
  }
}

/** An error the browser's speech recognition reported (`SpeechRecognitionErrorEvent.error`); null for one to ignore. */
export function errorFromSpeech(code: string, place: DictationPlace): DictationError | null {
  switch (code) {
    case "aborted":
      return null;
    case "no-speech":
      return NOTHING_HEARD;
    case "not-allowed":
      return permissionDenied(place);
    case "service-not-allowed":
      return { kind: "unavailable", title: "Dictation unavailable", message: "This browser's speech recognition is turned off. Turn it on in the browser's settings, or use another browser." };
    case "audio-capture":
      return NO_MICROPHONE;
    case "network":
      return { kind: "failed", title: "Transcription failed", message: "Your browser's speech recognition couldn't reach its service. Check your connection, then try again." };
    case "language-not-supported":
      return { kind: "failed", title: "Language not supported", message: "Your browser's speech recognition doesn't know this language. Pick another in the menu." };
    default:
      return FAILED;
  }
}

/**
 * An error the API answered for `POST /v1/workspaces/:id/dictation` (status 0: it couldn't be
 * reached). Refusals such as a spent budget come with words of their own: those are shown as sent.
 */
export function errorFromApi(status: number, code: string | null | undefined, message: string | null | undefined): DictationError {
  const said = message?.trim() || null;
  if (status === 413 || code === "too_large") {
    return { kind: "too_large", title: "Too long", message: said ?? "This recording is too long to transcribe. Dictate in shorter parts." };
  }
  if (code === "nothing_heard" || status === 422) return said && code === "nothing_heard" ? { ...NOTHING_HEARD, message: said } : NOTHING_HEARD;
  if (code === "dictation_unavailable") {
    return { kind: "unavailable", title: "Dictation unavailable", message: said ?? "Dictation isn't available in this workspace right now. Try again in a few minutes." };
  }
  if (status === 0 || code === "network_error") {
    return { kind: "failed", title: "Transcription failed", message: "Otterflo couldn't be reached, so nothing was transcribed. Check your connection, then try again." };
  }
  if (code && ["budget_spent", "included_spent", "plan_limit", "email_unverified", "no_model", "model_unpriced", "rate_limited", "forbidden"].includes(code)) {
    return { kind: "refused", title: "Dictation paused", message: said ?? FAILED.message };
  }
  if (status === 429) return { kind: "refused", title: "Dictation paused", message: said ?? "Too many dictations at once. Wait a moment, then try again." };
  return { ...FAILED, message: said && status < 500 ? said : said ? `The recording couldn't be turned into text: ${said}` : FAILED.message };
}
