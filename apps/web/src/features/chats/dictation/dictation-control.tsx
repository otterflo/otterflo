import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type JSX, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { Cancel01Icon, HugeiconsIcon, Mic01Icon } from "@otterflo/ui/lib/icons";
import { ariaKeyShortcut, detectPlatform } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { desktopBridge } from "@/features/desktop/bridge";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { dictationQuery, transcribe } from "./api";
import { dictationReducer, formatElapsed, INITIAL_DICTATION, isBusy, reportedState } from "./dictation-machine";
import { DictationMenu } from "./dictation-menu";
import { canRecordAudio, type DictationEngine, pickEngine, readSpeechResults, type SpeechRecognitionLike, speechRecognitionOf } from "./engine";
import { type DictationError, type DictationPlace, errorFromApi, errorFromMedia, errorFromSpeech, FAILED, NOTHING_HEARD, stoppedAtMaxNotice } from "./errors";
import { DICTATION_SHORTCUT } from "./keys";
import { recognitionLanguage } from "./languages";
import { closeStream, openMicrophone, type Recording, startRecording } from "./recorder";
import { useDictationSettings } from "./settings";
import { useLevel } from "./use-microphones";

/*
 * Voice dictation in the chat composer (contracts/product-api.md, "Dictation"): a mic and a
 * chevron. Click the mic to record and again to stop: the recording is transcribed and its text
 * goes to `onText`, which the composer puts at the caret (./insert-text.ts). Esc cancels. The
 * chevron's menu shows the input level, picks the microphone and the language (kept per person on
 * this device). The workspace's server transcribes when it can; else the browser's own speech
 * recognition, with its words shown as they come; else there's no mic.
 */

export interface DictationControlProps {
  /** Called with the transcript; the composer inserts it at the caret (with a space if needed). */
  onText: (text: string) => void;
  /** Off while sending is off. */
  disabled?: boolean;
  /** Recording state, so the composer can show it in the field and block Send while recording. */
  onStateChange?: (state: "idle" | "recording" | "transcribing") => void;
}

/** How long a notice (an error, the 10-minute stop) stays before it closes itself. */
const NOTICE_MS = 8_000;

function placeOf(): DictationPlace {
  if (!desktopBridge()) return "browser";
  return detectPlatform() === "mac" ? "mac-app" : "desktop-app";
}

export function DictationControl({ onText, disabled = false, onStateChange }: DictationControlProps): JSX.Element | null {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const info = useQuery(dictationQuery(workspace.id));
  const Recognition = useMemo(() => speechRecognitionOf(), []);
  const recordable = useMemo(() => canRecordAudio(), []);
  const engine = info.data ? pickEngine(info.data.engine, Recognition !== null, recordable) : null;
  const maxSeconds = info.data?.maxSeconds ?? 600;
  const maxBytes = info.data?.maxBytes ?? 25_000_000;

  const [settings, updateSettings] = useDictationSettings();
  const [state, dispatch] = useReducer(dictationReducer, INITIAL_DICTATION);
  const [notice, setNotice] = useState<DictationError | null>(null);
  const [heard, setHeard] = useState("");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const level = useLevel(state.phase === "recording" && engine === "server" ? stream : null);

  // What the async steps check: the session they belong to, and what they hold to let go of.
  const live = useRef({ session: 0, recording: null as Recording | null, stream: null as MediaStream | null, recognition: null as SpeechRecognitionLike | null, abort: null as AbortController | null });
  live.current.session = state.session;
  const callbacks = useRef({ onText, onStateChange });
  callbacks.current = { onText, onStateChange };
  const anchor = useRef<HTMLSpanElement>(null);
  /** The latest `stop`, for timers and the microphone's own end. */
  const stopRef = useRef<(atMax?: boolean) => void>(() => undefined);

  const release = useCallback(() => {
    const held = live.current;
    held.recording?.cancel();
    held.recording = null;
    closeStream(held.stream);
    held.stream = null;
    if (held.recognition) {
      // Its end must not deliver what it heard.
      held.recognition.onresult = null;
      held.recognition.onerror = null;
      held.recognition.onend = null;
      held.recognition.abort();
    }
    held.recognition = null;
    held.abort?.abort();
    held.abort = null;
    setStream(null);
  }, []);

  // The composer hears idle, recording and transcribing, once each change.
  const reported = reportedState(state.phase);
  const lastReported = useRef(reported);
  useEffect(() => {
    if (lastReported.current === reported) return;
    lastReported.current = reported;
    callbacks.current.onStateChange?.(reported);
  }, [reported]);

  // Errors show in the popover; a dismissed one leaves the machine's error state too.
  useEffect(() => {
    if (state.phase === "error" && state.error) setNotice(state.error);
  }, [state.phase, state.error]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const dismiss = useCallback(() => {
    setNotice(null);
    dispatch({ type: "dismiss" });
  }, []);

  const deliver = useCallback((session: number, text: string) => {
    if (live.current.session !== session) return;
    const words = text.replace(/\s+/g, " ").trim();
    if (!words) {
      dispatch({ type: "failed", session, error: NOTHING_HEARD });
      return;
    }
    callbacks.current.onText(words);
    dispatch({ type: "transcribed", session });
  }, []);

  /** Ends a server recording and sends it. */
  const finishServer = useCallback(
    async (session: number, seconds: number, atMax: boolean) => {
      const recording = live.current.recording;
      live.current.recording = null;
      if (!recording) return;
      const audio = await recording.stop();
      closeStream(live.current.stream);
      live.current.stream = null;
      setStream(null);
      if (live.current.session !== session) return;
      if (audio.size === 0) return dispatch({ type: "failed", session, error: NOTHING_HEARD });
      const abort = new AbortController();
      live.current.abort = abort;
      try {
        const result = await transcribe(workspace.id, audio, { language: settings.language, seconds, signal: abort.signal });
        if (atMax && live.current.session === session) setNotice(stoppedAtMaxNotice(maxSeconds));
        deliver(session, result.text);
      } catch (error) {
        if (abort.signal.aborted || live.current.session !== session) return;
        if (isApiError(error)) {
          // No server engine now: ask again, so the browser's own can take over.
          if (error.code === "dictation_unavailable") void queryClient.invalidateQueries({ queryKey: dictationQuery(workspace.id).queryKey });
          dispatch({ type: "failed", session, error: errorFromApi(error.status, error.code, error.message) });
        } else {
          dispatch({ type: "failed", session, error: FAILED });
        }
      } finally {
        if (live.current.abort === abort) live.current.abort = null;
      }
    },
    [workspace.id, settings.language, maxSeconds, deliver, queryClient],
  );

  const start = useCallback(
    (which: DictationEngine) => {
      setNotice(null);
      setHeard("");
      const session = state.session + 1;
      dispatch({ type: "start" });
      if (which === "browser" && Recognition) {
        const recognition = new Recognition();
        recognition.lang = recognitionLanguage(settings.language, globalThis.navigator?.language);
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        let words = "";
        recognition.onstart = () => dispatch({ type: "granted", session, at: Date.now() });
        recognition.onresult = (event) => {
          const { final, interim } = readSpeechResults(event);
          words = [final, interim].filter(Boolean).join(" ");
          setHeard(words);
        };
        recognition.onerror = (event) => {
          const error = errorFromSpeech(event.error, placeOf());
          if (error) dispatch({ type: "failed", session, error });
        };
        // It ends when stopped, and on its own after a long silence: either way, what it heard goes in.
        recognition.onend = () => {
          if (live.current.recognition === recognition) live.current.recognition = null;
          setHeard("");
          // Ended on its own (a long silence): stop first, so its words go in as after a click.
          dispatch({ type: "stop", at: Date.now() });
          deliver(session, words);
        };
        live.current.recognition = recognition;
        try {
          recognition.start();
        } catch (error) {
          live.current.recognition = null;
          dispatch({ type: "denied", session, error: errorFromMedia(error, placeOf()) });
        }
        return;
      }
      openMicrophone(settings.deviceId)
        .then((opened) => {
          if (live.current.session !== session) return closeStream(opened);
          live.current.stream = opened;
          setStream(opened);
          try {
            live.current.recording = startRecording(opened);
          } catch (error) {
            closeStream(opened);
            live.current.stream = null;
            setStream(null);
            dispatch({ type: "denied", session, error: errorFromMedia(error, placeOf()) });
            return;
          }
          dispatch({ type: "granted", session, at: Date.now() });
          // The microphone went away (unplugged): what was recorded until then is sent.
          opened.getAudioTracks()[0]?.addEventListener("ended", () => {
            if (live.current.session === session && live.current.recording) stopRef.current();
          });
        })
        .catch((error: unknown) => {
          if (live.current.session === session) dispatch({ type: "denied", session, error: errorFromMedia(error, placeOf()) });
        });
    },
    [state.session, Recognition, settings.language, settings.deviceId, deliver],
  );

  const stop = useCallback(
    (atMax = false) => {
      const at = Date.now();
      const seconds = state.startedAt === null ? state.elapsedMs / 1000 : (at - state.startedAt) / 1000;
      dispatch(atMax ? { type: "max", at } : { type: "stop", at });
      if (state.phase === "requesting") return release();
      if (live.current.recognition) {
        if (atMax) setNotice(stoppedAtMaxNotice(maxSeconds));
        live.current.recognition.stop();
        return;
      }
      void finishServer(state.session, seconds, atMax);
    },
    [state.phase, state.session, state.startedAt, state.elapsedMs, maxSeconds, release, finishServer],
  );

  const cancel = useCallback(() => {
    // Anything on its way for this session is dropped from now (the next render sets the new session).
    live.current.session = -1;
    dispatch({ type: "cancel" });
    setHeard("");
    release();
  }, [release]);

  const toggle = useCallback(() => {
    if (disabled || !engine) return;
    if (state.phase === "recording") return stop();
    if (state.phase === "requesting" || state.phase === "transcribing") return cancel();
    start(engine);
  }, [disabled, engine, state.phase, stop, cancel, start]);

  // The elapsed time, and the stop at the longest a dictation may be (or the size the server takes).
  stopRef.current = stop;
  useEffect(() => {
    if (state.phase !== "recording") return;
    const startedAt = state.startedAt;
    const timer = setInterval(() => {
      const at = Date.now();
      dispatch({ type: "tick", at });
      const tooLong = startedAt !== null && at - startedAt >= maxSeconds * 1000;
      const tooBig = (live.current.recording?.bytes() ?? 0) >= maxBytes * 0.97;
      if (tooLong || tooBig) {
        clearInterval(timer);
        stopRef.current(true);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [state.phase, state.startedAt, maxSeconds, maxBytes]);

  // Esc cancels while it asks, records or transcribes: nothing is sent, or its text is dropped.
  useEffect(() => {
    if (!isBusy(state.phase)) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.phase, cancel]);

  // Off (sending is off), or gone: a dictation going stops, and nothing is sent.
  useEffect(() => {
    if (disabled && isBusy(state.phase)) cancel();
  }, [disabled, state.phase, cancel]);
  useEffect(() => () => release(), [release]);

  useShortcut(anchor, DICTATION_SHORTCUT, toggle, { enabled: !disabled && engine !== null });

  if (!info.data) {
    // Still asking the server: a quiet mic where the browser can dictate anyway, so nothing jumps.
    return Recognition ? (
      <Button variant="ghost" size="icon" aria-label="Dictate" disabled>
        <HugeiconsIcon icon={Mic01Icon} strokeWidth={1.5} />
      </Button>
    ) : null;
  }
  if (!engine) return null;

  const platform = detectPlatform();
  const recording = state.phase === "recording";
  const transcribing = state.phase === "transcribing";
  const label = recording ? "Stop dictating" : transcribing ? "Transcribing… (Esc cancels)" : state.phase === "requesting" ? "Cancel dictation" : "Dictate";
  const hint = engine === "browser" ? "Uses your browser's speech recognition" : null;
  const showHeard = engine === "browser" && recording && heard !== "";
  const popoverOpen = notice !== null || showHeard;

  const micButton = (
    <Button
      variant="ghost"
      size={recording || transcribing ? "sm" : "icon"}
      aria-label={label}
      aria-pressed={recording}
      // It shows notices, not a dialog the person opens: no popup to announce.
      aria-haspopup={false}
      aria-keyshortcuts={ariaKeyShortcut(DICTATION_SHORTCUT, platform)}
      disabled={disabled}
      onClick={toggle}
      className={cn(
        "rounded-r-none",
        (recording || transcribing) && "h-7 gap-1.5 px-2 text-xs text-foreground tabular-nums aria-pressed:bg-destructive/10 aria-pressed:text-destructive",
      )}
    />
  );

  return (
    <span ref={anchor} className="inline-flex items-center" data-slot="dictation-control" data-state={reported}>
      <Popover
        open={popoverOpen}
        onOpenChange={(open) => {
          // Only a notice or the words heard open it; closing it puts either away.
          if (open) return;
          if (notice) dismiss();
          else setHeard("");
        }}
      >
        <Tooltip>
          <TooltipTrigger render={<PopoverTrigger render={micButton} />}>
            {recording ? (
              <>
                <LevelBars level={engine === "server" ? level : null} />
                {formatElapsed(state.elapsedMs)}
              </>
            ) : transcribing ? (
              <>
                <Spinner variant="current" aria-hidden className="size-3.5" />
                {formatElapsed(state.elapsedMs)}
              </>
            ) : (
              <HugeiconsIcon icon={Mic01Icon} strokeWidth={1.5} />
            )}
          </TooltipTrigger>
          <TooltipContent className="h-auto max-w-64 py-1.5 whitespace-normal">
            <span className="flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5">
                {label}
                {!transcribing ? <Kbd keys={recording || state.phase === "requesting" ? "escape" : DICTATION_SHORTCUT} /> : null}
              </span>
              {hint ? <span className="text-muted-foreground">{hint}</span> : null}
            </span>
          </TooltipContent>
        </Tooltip>
        <PopoverContent side="top" align="end" initialFocus={false} finalFocus={false} className="w-72 gap-1 p-3">
          {notice ? (
            <div role="alert" className="flex items-start gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">{notice.title}</span>
                <span className="text-xs text-muted-foreground">{notice.message}</span>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={dismiss}>
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
              </Button>
            </div>
          ) : (
            <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
              {heard}
            </p>
          )}
        </PopoverContent>
      </Popover>
      <DictationMenu engine={engine} settings={settings} onSettingsChange={updateSettings} recordingStream={recording ? stream : null} disabled={disabled} />
    </span>
  );
}

/** Three bars that follow the microphone while it records; a steady dot when the level isn't known (the browser's recognition). */
function LevelBars({ level }: { level: number | null }) {
  if (level === null) return <span aria-hidden className="size-2 animate-pulse rounded-full bg-destructive" />;
  const heights = [0.55, 1, 0.75].map((weight) => Math.max(0.2, Math.min(1, level * weight * 1.4)));
  return (
    <span aria-hidden className="flex h-3.5 items-center gap-[2px]">
      {heights.map((height, index) => (
        <span key={index} className="w-[3px] rounded-full bg-current transition-[height] duration-75" style={{ height: `${Math.round(height * 100)}%` }} />
      ))}
    </span>
  );
}
