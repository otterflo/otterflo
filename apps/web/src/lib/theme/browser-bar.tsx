import { useTheme } from "next-themes";
import { useEffect } from "react";

/** The page's color in each mode: `--background` in packages/ui/src/styles/globals.css, and index.html's `theme-color`. */
export const BAR_COLORS = { light: "#ffffff", dark: "#282828" } as const;

/**
 * Gives the browser's own bar the page's color. index.html says it for the system's light and dark;
 * this keeps it right for someone who picked the other one in the app.
 */
export function BrowserBar() {
  const { resolvedTheme } = useTheme();
  useEffect(() => {
    if (resolvedTheme !== "light" && resolvedTheme !== "dark") return;
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = BAR_COLORS[resolvedTheme];
  }, [resolvedTheme]);
  return null;
}
