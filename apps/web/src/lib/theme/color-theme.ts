import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "@/lib/local-storage";

/**
 * The color themes (docs/design.md, "Themes"), Otterflo's own first. Each has a light and a dark
 * side in packages/ui/src/styles/themes.css; Light, Dark or System is chosen apart, with next-themes.
 * The choice is per device, like Light and Dark.
 */
export const COLOR_THEMES = [
  { id: "otterflo", name: "Otterflo", note: "Indigo" },
  { id: "kelp", name: "Kelp", note: "Sea green" },
  { id: "riverbed", name: "Riverbed", note: "Slate and river blue" },
  { id: "sandbar", name: "Sandbar", note: "Warm paper and plum" },
  { id: "pebble", name: "Pebble", note: "Graphite" },
] as const;

export type ColorTheme = (typeof COLOR_THEMES)[number]["id"];

export const DEFAULT_COLOR_THEME: ColorTheme = "otterflo";

const STORAGE_KEY = "otterflo.colorTheme";

export const isColorTheme = (value: unknown): value is ColorTheme => COLOR_THEMES.some((theme) => theme.id === value);

export function readColorTheme(): ColorTheme {
  return readStored(STORAGE_KEY, DEFAULT_COLOR_THEME, isColorTheme);
}

/** The `data-theme` a theme puts on an element: none for Otterflo's own look. */
export function themeAttribute(theme: ColorTheme): string | undefined {
  return theme === DEFAULT_COLOR_THEME ? undefined : theme;
}

type ThemeRoot = Pick<HTMLElement, "setAttribute" | "removeAttribute">;

/** Puts the theme on the root element, where every token reads it. */
export function applyColorTheme(theme: ColorTheme, root: ThemeRoot | undefined = globalThis.document?.documentElement): void {
  if (!root) return;
  const value = themeAttribute(theme);
  if (value) root.setAttribute("data-theme", value);
  else root.removeAttribute("data-theme");
}

const listeners = new Set<() => void>();
let current: ColorTheme | null = null;

function snapshot(): ColorTheme {
  return (current ??= readColorTheme());
}

function changed(theme: ColorTheme): void {
  current = theme;
  applyColorTheme(theme);
  for (const listener of listeners) listener();
}

/** Chooses a theme on this device: saved, shown at once, and in the other tabs too. */
export function setColorTheme(theme: ColorTheme): void {
  writeStored(STORAGE_KEY, theme);
  changed(theme);
}

/** Before the first render: the saved theme on the root, and other tabs' choices as they come. */
export function startColorTheme(): void {
  applyColorTheme(snapshot());
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) changed(readColorTheme());
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useColorTheme(): [ColorTheme, (theme: ColorTheme) => void] {
  const theme = useSyncExternalStore(subscribe, snapshot, () => DEFAULT_COLOR_THEME);
  return [theme, setColorTheme];
}
