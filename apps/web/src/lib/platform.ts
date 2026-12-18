// The computer the app runs on, for what follows its system: code's size and line height are
// VS Code's defaults on each (docs/design.md, "Type"). Framework-free.

export type Platform = "mac" | "windows" | "linux" | "other";

interface NavigatorLike {
  platform?: string;
  userAgent?: string;
  userAgentData?: { platform?: string };
}

/** Which system this is, from the browser's own report. iPhones and iPads count as other. */
export function platformOf(
  nav: NavigatorLike | undefined = globalThis.navigator,
): Platform {
  const reported = (
    nav?.userAgentData?.platform ||
    nav?.platform ||
    ""
  ).toLowerCase();
  const agent = (nav?.userAgent ?? "").toLowerCase();
  if (/iphone|ipad|ipod/.test(agent)) return "other";
  if (reported.startsWith("mac") || (!reported && agent.includes("mac os x")))
    return "mac";
  if (reported.startsWith("win") || (!reported && agent.includes("windows")))
    return "windows";
  if (reported.includes("linux") || (!reported && /linux|x11/.test(agent)))
    return "linux";
  return "other";
}

/** Code's font size and line height in pixels: VS Code's defaults (12 on 18 on the Mac, else 14 on 19). */
export function codeMetrics(platform: Platform = platformOf()): {
  size: number;
  leading: number;
} {
  return platform === "mac"
    ? { size: 12, leading: 18 }
    : { size: 14, leading: 19 };
}

/** Marks the page with its system (`<html data-platform="mac">`), which the code sizes in the styles follow. */
export function markPlatform(
  root: HTMLElement | undefined = globalThis.document?.documentElement,
): void {
  if (root) root.dataset.platform = platformOf();
}
