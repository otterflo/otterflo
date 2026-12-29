import { useCallback, useEffect, useState } from "react";

/** Reads a JSON value from localStorage. Never throws; storage can be off or full. */
export function readStored<T>(key: string, fallback: T, isValid: (value: unknown) => value is T): T {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (raw === null || raw === undefined) return fallback;
    const value: unknown = JSON.parse(raw);
    return isValid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

/** Writes a JSON value to localStorage, or removes it for undefined. Never throws. */
export function writeStored(key: string, value: unknown): void {
  try {
    if (value === undefined) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows and full storage: the value lives for this page only.
  }
}

/** Keys nothing reads anymore: the choice of a color theme, from when there were several. */
const RETIRED_KEYS = ["otterflo.colorTheme"];

/** Removes them when the app starts, so they don't stay on a device forever. */
export function removeRetiredKeys(): void {
  for (const key of RETIRED_KEYS) writeStored(key, undefined);
}

export const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
export const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
export const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** State that survives reloads on this device. */
export function useStoredState<T>(
  key: string,
  fallback: T,
  isValid: (value: unknown) => value is T,
): [T, (value: T | ((previous: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => readStored(key, fallback, isValid));

  // A new key (another workspace) reads its own value.
  const [loadedKey, setLoadedKey] = useState(key);
  if (loadedKey !== key) {
    setLoadedKey(key);
    setValue(readStored(key, fallback, isValid));
  }

  useEffect(() => {
    writeStored(key, value);
  }, [key, value]);

  const set = useCallback((next: T | ((previous: T) => T)) => setValue(next), []);
  return [value, set];
}
