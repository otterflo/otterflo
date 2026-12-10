/*
 * Which engine transcribes (contracts/product-api.md, "Dictation"): the server when the workspace
 * can (`GET /v1/workspaces/:id/dictation` says `server`), else the browser's own speech
 * recognition when it has one, else none, and the mic is hidden.
 */

export type DictationEngine = "server" | "browser";

/** The API's answer: it never says `browser`, which the client decides. */
export type ApiDictationEngine = "server" | null;

/**
 * `canRecord`: the page can record audio to send (`getUserMedia` and `MediaRecorder`; not on a page
 * that isn't a secure context, nor in a web view without them). Without it the server can't hear
 * anything, so the browser's own recognition is the only way left.
 */
export function pickEngine(apiEngine: ApiDictationEngine | undefined, hasSpeechRecognition: boolean, canRecord = true): DictationEngine | null {
  if (apiEngine === "server" && canRecord) return "server";
  return hasSpeechRecognition ? "browser" : null;
}

/** Whether this page can record audio to send: a microphone API and a recorder. */
export function canRecordAudio(win: unknown = globalThis.window): boolean {
  if (!win || typeof win !== "object") return false;
  const scope = win as { navigator?: { mediaDevices?: { getUserMedia?: unknown } }; MediaRecorder?: unknown };
  return typeof scope.navigator?.mediaDevices?.getUserMedia === "function" && typeof scope.MediaRecorder === "function";
}

/** The parts of the Web Speech API dictation uses. */
export interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: { error: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

export interface SpeechResultEventLike {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; length: number; [index: number]: { transcript: string } }>;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

/** The browser's speech recognition (`SpeechRecognition`, or WebKit's prefixed one), or null. */
export function speechRecognitionOf(win: unknown = globalThis.window): SpeechRecognitionConstructor | null {
  if (!win || typeof win !== "object") return null;
  const scope = win as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const ctor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as SpeechRecognitionConstructor) : null;
}

/** What recognition has heard so far: the final words, and the words it may still change. */
export function readSpeechResults(event: SpeechResultEventLike): { final: string; interim: string } {
  let final = "";
  let interim = "";
  for (let index = 0; index < event.results.length; index++) {
    const result = event.results[index]!;
    const text = result[0]?.transcript ?? "";
    if (result.isFinal) final += text;
    else interim += text;
  }
  return { final: final.replace(/\s+/g, " ").trim(), interim: interim.replace(/\s+/g, " ").trim() };
}
