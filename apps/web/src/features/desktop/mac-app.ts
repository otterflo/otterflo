/**
 * The Otterflo app for macOS, offered to people in a browser (contracts/desktop.md, "Releases"):
 * where "Get the Mac app" goes and what the app runs on. Every release attaches its signed DMG
 * (`Otterflo_<version>_aarch64.dmg`) to the GitHub release of its tag, so the link is the latest
 * release's page; a build can send it to another page or file with `VITE_MAC_APP_URL`. Plain
 * TypeScript, tested on its own (__tests__/mac-app.test.ts).
 */

/** The latest release's page on GitHub, where its DMG is. */
export const MAC_APP_RELEASES_URL = "https://github.com/otterflo/otterflo/releases/latest";

/** What the app runs on, plainly: releases are built for Apple silicon only (`tauri.conf.json`: macOS 13). */
export const MAC_APP_NEEDS = "For Macs with Apple silicon (M1 or later) on macOS 13 or later. Not for Intel Macs yet.";

/** The same, as a menu item's hint. */
export const MAC_APP_NEEDS_SHORT = "Apple silicon";

export interface MacAppOffer {
  url: string;
  needs: string;
}

/** Where "Get the Mac app" goes: `VITE_MAC_APP_URL` when a build sets one, else the latest release. */
export function macAppUrl(env: Record<string, string | undefined>): string {
  return env.VITE_MAC_APP_URL?.trim() || MAC_APP_RELEASES_URL;
}

/** The app to offer, or null inside the app itself, which has it already. */
export function macAppOffer(env: Record<string, string | undefined>, inApp: boolean): MacAppOffer | null {
  return inApp ? null : { url: macAppUrl(env), needs: MAC_APP_NEEDS };
}
