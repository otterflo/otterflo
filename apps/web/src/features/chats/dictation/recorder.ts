import { blobType, pickMimeType } from "./mime";

/*
 * The browser's side of a server dictation: the microphone (`getUserMedia`, the picked device,
 * else the default) and a MediaRecorder on it, in the first type the browser records
 * (./mime.ts). Nothing is kept: the recording lives in memory until it is sent, then dropped.
 */

/** Opus speech is clear at this rate, and 10 minutes stay near 4 MB; Safari's AAC is about the same. */
const BITS_PER_SECOND = 48_000;

/** The microphone, as `deviceId` picks it (null: the default). A picked one that is gone falls back to the default. */
export async function openMicrophone(deviceId: string | null): Promise<MediaStream> {
  const media = globalThis.navigator?.mediaDevices;
  if (!media?.getUserMedia) throw Object.assign(new Error("This browser can't record audio here."), { name: "NotSupportedError" });
  const audio = (id: string | null): MediaTrackConstraints => ({ ...(id ? { deviceId: { exact: id } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true });
  try {
    return await media.getUserMedia({ audio: audio(deviceId) });
  } catch (error) {
    const name = error && typeof error === "object" && "name" in error ? String((error as { name: unknown }).name) : "";
    if (deviceId && (name === "OverconstrainedError" || name === "NotFoundError")) return media.getUserMedia({ audio: audio(null) });
    throw error;
  }
}

/** Stops every track, so the browser's recording light goes out. */
export function closeStream(stream: MediaStream | null | undefined): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export interface Recording {
  readonly mimeType: string;
  /** Bytes recorded so far, for the size limit. */
  bytes(): number;
  /** Ends it and gives the recording. */
  stop(): Promise<Blob>;
  /** Ends it and drops what was recorded. */
  cancel(): void;
}

/** Starts recording `stream`. Throws when the browser has no MediaRecorder or refuses the stream. */
export function startRecording(stream: MediaStream): Recording {
  const Recorder = globalThis.MediaRecorder;
  if (!Recorder) throw Object.assign(new Error("This browser can't record audio."), { name: "NotSupportedError" });
  const chosen = pickMimeType(typeof Recorder.isTypeSupported === "function" ? (type) => Recorder.isTypeSupported(type) : null);
  const recorder = new Recorder(stream, chosen ? { mimeType: chosen, audioBitsPerSecond: BITS_PER_SECOND } : { audioBitsPerSecond: BITS_PER_SECOND });
  let chunks: Blob[] = [];
  let size = 0;
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) {
      chunks.push(event.data);
      size += event.data.size;
    }
  };
  // A chunk a second, so the size is known as it grows.
  recorder.start(1000);
  const typeOf = () => blobType(recorder.mimeType || chosen);
  return {
    get mimeType() {
      return recorder.mimeType || chosen;
    },
    bytes: () => size,
    stop: () =>
      new Promise<Blob>((resolve) => {
        const done = () => resolve(new Blob(chunks, { type: typeOf() }));
        if (recorder.state === "inactive") return done();
        recorder.onstop = done;
        recorder.stop();
      }),
    cancel: () => {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      chunks = [];
      size = 0;
      if (recorder.state !== "inactive") recorder.stop();
    },
  };
}
