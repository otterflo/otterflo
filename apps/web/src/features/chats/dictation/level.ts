/*
 * The microphone's level for the meter (a Web Audio analyzer node's time-domain bytes, around 128),
 * and the microphones as the menu lists them. Framework-free.
 */

/** 0 (silence) to 1 (loud) from one frame of `getByteTimeDomainData`: its RMS, eased so speech fills the meter. */
export function levelOf(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index++) {
    const centered = ((samples[index] ?? 128) - 128) / 128;
    sum += centered * centered;
  }
  const rms = Math.sqrt(sum / samples.length);
  // Speech sits around 0.02–0.2 RMS: a square root lifts it into the meter's middle.
  return Math.min(1, Math.sqrt(rms * 4));
}

/** A level that rises at once and falls back slowly, so the meter doesn't flicker. */
export function smoothLevel(previous: number, next: number): number {
  return next >= previous ? next : previous * 0.85 + next * 0.15;
}

export interface Microphone {
  deviceId: string;
  label: string;
}

/**
 * The microphones `enumerateDevices` gave: audio inputs only, `default` and `communications`
 * (Chrome's aliases for a real one) left out, and numbered while the browser hides their names
 * (before the person allows the microphone).
 */
export function microphonesOf(devices: ReadonlyArray<Pick<MediaDeviceInfo, "deviceId" | "kind" | "label">>): Microphone[] {
  const inputs = devices.filter((device) => device.kind === "audioinput" && device.deviceId !== "default" && device.deviceId !== "communications");
  const seen = new Set<string>();
  const microphones: Microphone[] = [];
  for (const device of inputs) {
    // Before permission, browsers give one input with an empty id: that is the default microphone.
    if (!device.deviceId || seen.has(device.deviceId)) continue;
    seen.add(device.deviceId);
    microphones.push({ deviceId: device.deviceId, label: device.label.trim() || `Microphone ${microphones.length + 1}` });
  }
  return microphones;
}

/** Whether the browser shows the microphones' names yet (it does once the person allowed one). */
export const hasLabels = (devices: ReadonlyArray<Pick<MediaDeviceInfo, "kind" | "label">>) =>
  devices.some((device) => device.kind === "audioinput" && device.label.trim() !== "");
