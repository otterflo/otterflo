import { useCallback, useEffect, useState } from "react";
import { readStored, writeStored } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";

/*
 * Dictation's picks on this device, for the signed-in person (`personKey`, as Plan first keeps
 * its own): the microphone and the language. Not per workspace: the same person at the same desk
 * speaks into the same microphone in each.
 */

export const DICTATION_SETTINGS_KEY = "otterflo.dictation";

export interface DictationSettings {
  /** A `MediaDeviceInfo.deviceId`; null for the system's default microphone. */
  deviceId: string | null;
  /** `auto`, or a BCP-47 tag such as `en` or `pt-BR`. */
  language: string;
}

export const DEFAULT_DICTATION_SETTINGS: DictationSettings = { deviceId: null, language: "auto" };

const TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** What was stored, checked field by field: anything unreadable falls back to the default. */
export function readDictationSettings(value: unknown): DictationSettings {
  if (!value || typeof value !== "object") return DEFAULT_DICTATION_SETTINGS;
  const raw = value as { deviceId?: unknown; language?: unknown };
  const deviceId = typeof raw.deviceId === "string" && raw.deviceId && raw.deviceId !== "default" && raw.deviceId.length <= 512 ? raw.deviceId : null;
  const language = typeof raw.language === "string" && (raw.language === "auto" || TAG.test(raw.language)) ? raw.language : "auto";
  return { deviceId, language };
}

const isAnything = (value: unknown): value is unknown => value !== undefined;

/** The person's picks, kept as they change. */
export function useDictationSettings(): [DictationSettings, (patch: Partial<DictationSettings>) => void] {
  const key = personKey(DICTATION_SETTINGS_KEY);
  const [settings, setSettings] = useState<DictationSettings>(() => readDictationSettings(readStored(key, null, isAnything)));
  useEffect(() => setSettings(readDictationSettings(readStored(key, null, isAnything))), [key]);
  const update = useCallback(
    (patch: Partial<DictationSettings>) =>
      setSettings((previous) => {
        const next = readDictationSettings({ ...previous, ...patch });
        writeStored(key, next.deviceId === null && next.language === "auto" ? undefined : next);
        return next;
      }),
    [key],
  );
  return [settings, update];
}
