/**
 * The Otterflo desktop app, offered to people in a browser (contracts/desktop.md, "Releases"):
 * the download for the visitor's OS, and what the app runs on. Each desktop release publishes its
 * files at addresses that always hold the latest (the website links the same files); a build can
 * send the Mac's elsewhere with `VITE_MAC_APP_URL`. Every file is also on its tag's GitHub release
 * (`ALL_DOWNLOADS_URL`). Plain TypeScript, tested on its own (__tests__/mac-app.test.ts).
 */
import type { BrowserOs } from "./platform";

const RELEASES = "https://releases.otterflo.com/desktop";

/** The latest release's DMG. */
export const MAC_APP_DMG_URL = `${RELEASES}/Otterflo.dmg`;

/** The latest release's page on GitHub, with every file and how to check it. */
export const ALL_DOWNLOADS_URL = "https://github.com/otterflo/otterflo/releases/latest";

/** The same page, as the Mac's offer named it first. */
export const MAC_APP_RELEASES_URL = ALL_DOWNLOADS_URL;

/** What the app runs on, plainly: releases are built for Apple silicon only (`tauri.conf.json`: macOS 13). */
export const MAC_APP_NEEDS = "For Macs with Apple silicon (M1 or later) on macOS 13 or later. Not for Intel Macs yet.";

/** The same, as a menu item's hint. */
export const MAC_APP_NEEDS_SHORT = "Apple silicon";

/** The Windows installers, x64 and Arm. */
export const WINDOWS_X64_URL = `${RELEASES}/Otterflo_x64-setup.exe`;
export const WINDOWS_ARM_URL = `${RELEASES}/Otterflo_arm64-setup.exe`;

export const WINDOWS_NEEDS = "For Windows 11, x64 or Arm.";

/** The Windows app isn't signed yet, so SmartScreen may stop it once. */
export const WINDOWS_UNSIGNED_NOTE = "Windows may warn that the app is from an unknown publisher: choose More info › Run anyway.";

export const LINUX_NEEDS = "A .deb for Ubuntu and Debian, an .rpm for Fedora, or an AppImage for any other Linux.";

/** The Linux packages, per architecture: `.deb`, `.rpm` and AppImage. */
export const LINUX_DOWNLOADS: Record<"x86_64" | "aarch64", readonly AppDownload[]> = {
  x86_64: [
    { label: ".deb", detail: "Ubuntu, Debian", url: `${RELEASES}/Otterflo_amd64.deb` },
    { label: ".rpm", detail: "Fedora", url: `${RELEASES}/Otterflo_x86_64.rpm` },
    { label: "AppImage", detail: "Any other Linux", url: `${RELEASES}/Otterflo_x86_64.AppImage` },
  ],
  aarch64: [
    { label: ".deb", detail: "Ubuntu, Debian", url: `${RELEASES}/Otterflo_arm64.deb` },
    { label: ".rpm", detail: "Fedora", url: `${RELEASES}/Otterflo_aarch64.rpm` },
    { label: "AppImage", detail: "Any other Linux", url: `${RELEASES}/Otterflo_aarch64.AppImage` },
  ],
};

export interface AppDownload {
  /** ".deb", "Arm". */
  label: string;
  /** "Ubuntu, Debian". */
  detail: string;
  url: string;
}

/** The desktop app to offer a visitor. */
export interface DesktopAppOffer {
  os: BrowserOs;
  /** The button: "Get the Windows app", or "Get the desktop app" when the OS isn't one the app is for. */
  label: string;
  /** Settings › Account's row: "The Windows app". */
  name: string;
  /** The button's download; null on Linux, where the button opens `downloads`. */
  url: string | null;
  /** Windows' other architecture, as a second link; Linux's packages for this architecture. */
  downloads: readonly AppDownload[];
  /** What the app runs on, in a sentence. */
  needs: string;
  /** The same, as a menu item's hint: "Apple silicon", "Windows 11". */
  short: string;
  /** One quiet line under the button, or null: Windows' unknown publisher. */
  note: string | null;
  /** Every release file, on GitHub. */
  allDownloads: string;
  /** What the app makes of a workspace there: a drive in Finder on the Mac, a folder elsewhere. */
  workspaceLine: string;
}

/** Where "Get the Mac app" goes: `VITE_MAC_APP_URL` when a build sets one, else the latest DMG. */
export function macAppUrl(env: Record<string, string | undefined>): string {
  return env.VITE_MAC_APP_URL?.trim() || MAC_APP_DMG_URL;
}

/**
 * The app to offer a visitor on `os`, or null inside the app itself, which has it already. `arch`
 * is what the browser said about its processor ("arm", "x86") or null; Windows offers x64 unless
 * it said Arm, with the other as a second link.
 */
export function desktopAppOffer(env: Record<string, string | undefined>, inApp: boolean, os: BrowserOs, arch: "arm" | "x86" | null = null): DesktopAppOffer | null {
  if (inApp) return null;
  const base = { os, allDownloads: ALL_DOWNLOADS_URL, note: null, workspaceLine: "Your workspace as a folder on your computer" };
  switch (os) {
    case "macos":
      return {
        ...base,
        label: "Get the Mac app",
        name: "The Mac app",
        url: macAppUrl(env),
        downloads: [],
        needs: MAC_APP_NEEDS,
        short: MAC_APP_NEEDS_SHORT,
        workspaceLine: "Your workspace as a drive in Finder",
      };
    case "windows": {
      const arm = arch === "arm";
      return {
        ...base,
        label: "Get the Windows app",
        name: "The Windows app",
        url: arm ? WINDOWS_ARM_URL : WINDOWS_X64_URL,
        downloads: [arm ? { label: "x64", detail: "Intel and AMD", url: WINDOWS_X64_URL } : { label: "Arm", detail: "Snapdragon and other Arm PCs", url: WINDOWS_ARM_URL }],
        needs: WINDOWS_NEEDS,
        short: "Windows 11",
        note: WINDOWS_UNSIGNED_NOTE,
      };
    }
    case "linux":
      return {
        ...base,
        label: "Get the Linux app",
        name: "The Linux app",
        url: null,
        downloads: LINUX_DOWNLOADS[arch === "arm" ? "aarch64" : "x86_64"],
        needs: LINUX_NEEDS,
        short: arch === "arm" ? "Linux, Arm" : "Linux, x64",
      };
    default:
      return {
        ...base,
        label: "Get the desktop app",
        name: "The desktop app",
        url: ALL_DOWNLOADS_URL,
        downloads: [],
        needs: "For Macs with Apple silicon, Windows 11 and Linux.",
        short: "Mac, Windows, Linux",
      };
  }
}
