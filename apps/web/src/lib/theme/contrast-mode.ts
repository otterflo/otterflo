import { useSyncExternalStore } from "react";

const CONTRAST = "(forced-colors: active)";
const DARK = "(prefers-color-scheme: dark)";

/** The light or dark of the system's contrast theme (Windows' high contrast), or undefined without one. */
export function contrastMode(matches: (query: string) => boolean): "light" | "dark" | undefined {
  if (!matches(CONTRAST)) return undefined;
  return matches(DARK) ? "dark" : "light";
}

function subscribe(onChange: () => void) {
  const queries = [CONTRAST, DARK].map((query) => window.matchMedia(query));
  for (const query of queries) query.addEventListener("change", onChange);
  return () => queries.forEach((query) => query.removeEventListener("change", onChange));
}

/**
 * The mode the app takes in high contrast, whatever is picked in Settings. The system paints words and grounds there,
 * but icons and pictures keep the app's colors, and light mode's can't be seen on the system's black.
 */
export const useContrastMode = () =>
  useSyncExternalStore(
    subscribe,
    () => contrastMode((query) => window.matchMedia(query).matches),
    () => undefined,
  );
