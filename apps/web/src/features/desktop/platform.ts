/**
 * The computer the Otterflo app runs on (contracts/desktop.md, "The bridge": `platform()`), and
 * the words that change with it: where Show in … opens, the trash's name, path separators. Also
 * the browser's own OS, for the app's window before the app answers and for "Get the desktop app".
 * Framework-free; `useDesktopPlatform()` in ./queries.ts reads it once.
 */
import type { DesktopArch, DesktopOs, DesktopPlatform, OtterfloDesktop } from "./bridge";

/** Apps from before Windows and Linux have no `platform()`: they are all the Mac app. */
export const MAC_PLATFORM: DesktopPlatform = { os: "macos", arch: "aarch64", drives: true, fileManager: "Finder" };

const FILE_MANAGERS: Record<DesktopOs, string> = { macos: "Finder", windows: "File Explorer", linux: "Files" };

const OSES = new Set<DesktopOs>(["macos", "windows", "linux"]);
const ARCHES = new Set<DesktopArch>(["aarch64", "x86_64"]);

/** The app's answer, checked field by field; anything it can't read is the Mac. */
export function readPlatform(value: unknown): DesktopPlatform {
  if (!value || typeof value !== "object") return MAC_PLATFORM;
  const raw = value as Record<string, unknown>;
  const os = OSES.has(raw.os as DesktopOs) ? (raw.os as DesktopOs) : "macos";
  const arch = ARCHES.has(raw.arch as DesktopArch) ? (raw.arch as DesktopArch) : os === "macos" ? "aarch64" : "x86_64";
  const drives = typeof raw.drives === "boolean" ? raw.drives : os === "macos";
  const fileManager = typeof raw.fileManager === "string" && raw.fileManager.trim() ? raw.fileManager.trim() : FILE_MANAGERS[os];
  return { os, arch, drives, fileManager };
}

/**
 * What the app says it runs on. An app without `platform()` is the Mac; one whose answer fails
 * is what its window's browser says (`guessPlatform`).
 */
export async function desktopPlatform(bridge: Pick<OtterfloDesktop, "platform"> | null, nav: NavigatorLike | undefined = globalThis.navigator): Promise<DesktopPlatform> {
  if (!bridge || typeof bridge.platform !== "function") return MAC_PLATFORM;
  try {
    return readPlatform(await bridge.platform());
  } catch {
    return guessPlatform(nav);
  }
}

/** What a browser says about itself (`navigator`), as much as these lines read. */
export interface NavigatorLike {
  userAgentData?: { platform?: string; getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }> } | null;
  userAgent?: string;
  platform?: string;
}

/** The browser's OS: `userAgentData.platform` where there is one, else the user agent and `platform`. */
export type BrowserOs = DesktopOs | "other";

export function browserOs(nav: NavigatorLike | undefined): BrowserOs {
  if (!nav) return "other";
  const hinted = nav.userAgentData?.platform?.trim().toLowerCase();
  if (hinted) {
    if (hinted === "macos") return "macos";
    if (hinted === "windows") return "windows";
    if (hinted === "linux") return "linux";
    // Chrome OS, Android and others: no desktop app of theirs.
    return "other";
  }
  const agent = nav.userAgent ?? "";
  const platform = nav.platform ?? "";
  // Phones and tablets first: iPadOS says Macintosh, Android says Linux.
  if (/iPhone|iPad|iPod|Android|CrOS/i.test(agent)) return "other";
  if (/Mac/i.test(platform) || /Macintosh|Mac OS X/i.test(agent)) return /Mobile/i.test(agent) ? "other" : "macos";
  if (/Win/i.test(platform) || /Windows/i.test(agent)) return "windows";
  if (/Linux|X11/i.test(platform) || /Linux|X11/i.test(agent)) return "linux";
  return "other";
}

/** The browser's architecture from its user agent: "arm" or "x86" when it says plainly, else null (Windows never does). */
export function browserArch(nav: NavigatorLike | undefined): "arm" | "x86" | null {
  const agent = nav?.userAgent ?? "";
  if (/aarch64|arm64|armv8/i.test(agent)) return "arm";
  if (/x86_64|amd64/i.test(agent)) return "x86";
  return null;
}

/** The architecture the browser tells only when asked (`getHighEntropyValues`); null where it can't. */
export async function browserArchAsked(nav: NavigatorLike | undefined): Promise<"arm" | "x86" | null> {
  const ask = nav?.userAgentData?.getHighEntropyValues;
  if (typeof ask !== "function") return null;
  try {
    const { architecture } = await ask.call(nav!.userAgentData, ["architecture"]);
    return architecture === "arm" ? "arm" : architecture === "x86" ? "x86" : null;
  } catch {
    return null;
  }
}

/** The app's window guesses from its own browser until the app answers: the Mac unless it says Windows or Linux. */
export function guessPlatform(nav: NavigatorLike | undefined): DesktopPlatform {
  const os = browserOs(nav);
  if (os !== "windows" && os !== "linux") return MAC_PLATFORM;
  return { os, arch: browserArch(nav) === "arm" ? "aarch64" : "x86_64", drives: false, fileManager: FILE_MANAGERS[os] };
}

/** "Show in Finder", "Show in File Explorer", "Show in Files". */
export function revealLabel(platform: Pick<DesktopPlatform, "fileManager">): string {
  return `Show in ${platform.fileManager}`;
}

/** "Trash", or Windows' "Recycle Bin". */
export function trashName(platform: Pick<DesktopPlatform, "os">): string {
  return platform.os === "windows" ? "Recycle Bin" : "Trash";
}

/** A Windows path (`C:\Users\alex\…`, `\\server\share`): its parts are joined with `\`. */
export function isWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
}

/**
 * A path inside a local folder: `root` as the app sent it, then `relative` (`/Sales/q3.md`, as
 * the bridge writes paths inside a workspace), with the root's own separator.
 */
export function localPath(root: string, relative: string): string {
  const windows = isWindowsPath(root) || (root.includes("\\") && !root.includes("/"));
  const sep = windows ? "\\" : "/";
  const parts = relative.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return root;
  return `${root.replace(/[\\/]+$/, "")}${sep}${parts.join(sep)}`;
}

/** The name at the end of a path, with either separator: `acme` from `C:\Users\alex\Otterflo\acme`. */
export function pathName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/**
 * What signing an account out of the app takes off this computer: its drives on the Mac, its
 * folders' syncing elsewhere, and its Claude Code connections. `note`: Drives' footnote; `its`:
 * the sign-out dialog's line.
 */
export function signOutLine(platform: Pick<DesktopPlatform, "drives">, form: "note" | "its" = "note"): string {
  if (form === "its") {
    return platform.drives
      ? "Its drives and Claude Code connections leave this computer."
      : "Its folders stop syncing, and its Claude Code connections leave this computer.";
  }
  return platform.drives
    ? "Signing out removes only that account’s drives and Claude Code connections from this computer."
    : "Signing out stops only that account’s folders syncing, and removes its Claude Code connections from this computer.";
}
