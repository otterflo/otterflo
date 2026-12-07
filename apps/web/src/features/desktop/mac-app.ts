/**
 * The Otterflo app for macOS, offered to people in a browser (contracts/desktop.md, "Releases"):
 * where "Get the Mac app" goes and what the app runs on. Each desktop release publishes its signed
 * DMG at one address that always holds the latest (the website links the same file); a build can
 * send it elsewhere with `VITE_MAC_APP_URL`. Every DMG is also on its tag's GitHub release
 * (`MAC_APP_RELEASES_URL`). Plain TypeScript, tested on its own (__tests__/mac-app.test.ts).
 */

/** The latest release's DMG. */
export const MAC_APP_DMG_URL = "https://releases.otterflo.com/desktop/Otterflo.dmg";

/** The latest release's page on GitHub, with its DMG and how to check it. */
export const MAC_APP_RELEASES_URL = "https://github.com/otterflo/otterflo/releases/latest";

/** What the app runs on, plainly: releases are built for Apple silicon only (`tauri.conf.json`: macOS 13). */
export const MAC_APP_NEEDS = "For Macs with Apple silicon (M1 or later) on macOS 13 or later. Not for Intel Macs yet.";

/** The same, as a menu item's hint. */
export const MAC_APP_NEEDS_SHORT = "Apple silicon";

export interface MacAppOffer {
  url: string;
  needs: string;
}

/** Where "Get the Mac app" goes: `VITE_MAC_APP_URL` when a build sets one, else the latest DMG. */
export function macAppUrl(env: Record<string, string | undefined>): string {
  return env.VITE_MAC_APP_URL?.trim() || MAC_APP_DMG_URL;
}

/** The app to offer, or null inside the app itself, which has it already. */
export function macAppOffer(env: Record<string, string | undefined>, inApp: boolean): MacAppOffer | null {
  return inApp ? null : { url: macAppUrl(env), needs: MAC_APP_NEEDS };
}
