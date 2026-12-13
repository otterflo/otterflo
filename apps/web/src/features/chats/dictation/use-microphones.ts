import { useCallback, useEffect, useRef, useState } from "react";
import { hasLabels, levelOf, type Microphone, microphonesOf, smoothLevel } from "./level";

/*
 * The microphones and their live level, for the dictation menu: `enumerateDevices` (names come
 * once the person allowed a microphone, so it reads them again then and on `devicechange`), and
 * a Web Audio analyzer node on a stream while the meter shows.
 */

export interface Microphones {
  microphones: Microphone[];
  /** The default's own name ("Default - MacBook Pro Microphone"), when the browser gives one. */
  defaultLabel: string | null;
  /** The browser shows their names: the person allowed a microphone. */
  labeled: boolean;
  refresh: () => void;
}

export function useMicrophones(): Microphones {
  const [state, setState] = useState<Omit<Microphones, "refresh">>({ microphones: [], defaultLabel: null, labeled: false });
  const refresh = useCallback(() => {
    const media = globalThis.navigator?.mediaDevices;
    if (!media?.enumerateDevices) return;
    media
      .enumerateDevices()
      .then((devices) => {
        const named = devices.find((device) => device.kind === "audioinput" && device.deviceId === "default")?.label.trim();
        setState({ microphones: microphonesOf(devices), defaultLabel: named || null, labeled: hasLabels(devices) });
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    const media = globalThis.navigator?.mediaDevices;
    media?.addEventListener?.("devicechange", refresh);
    return () => media?.removeEventListener?.("devicechange", refresh);
  }, [refresh]);
  return { ...state, refresh };
}

type AudioContextConstructor = typeof AudioContext;

/** The stream's level, 0 to 1, about 20 times a second while `stream` is set; 0 without one. */
export function useLevel(stream: MediaStream | null): number {
  const [level, setLevel] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    if (!stream || !stream.getAudioTracks().length) {
      setLevel(0);
      return;
    }
    const scope = globalThis as unknown as { AudioContext?: AudioContextConstructor; webkitAudioContext?: AudioContextConstructor };
    const Context = scope.AudioContext ?? scope.webkitAudioContext;
    if (!Context) return;
    let context: AudioContext;
    try {
      context = new Context();
    } catch {
      return;
    }
    void context.resume().catch(() => undefined);
    const analyzer = context.createAnalyser(); // spelling: allow (the Web Audio API's name)
    analyzer.fftSize = 512;
    const source = context.createMediaStreamSource(stream);
    source.connect(analyzer);
    const samples = new Uint8Array(analyzer.fftSize);
    let frame = 0;
    let shown = 0;
    let at = 0;
    const read = (time: number) => {
      analyzer.getByteTimeDomainData(samples);
      shown = smoothLevel(shown, levelOf(samples));
      if (time - at > 50 && Math.abs(shown - last.current) > 0.01) {
        at = time;
        last.current = shown;
        setLevel(shown);
      }
      frame = requestAnimationFrame(read);
    };
    frame = requestAnimationFrame(read);
    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      void context.close().catch(() => undefined);
      last.current = 0;
      setLevel(0);
    };
  }, [stream]);
  return level;
}
