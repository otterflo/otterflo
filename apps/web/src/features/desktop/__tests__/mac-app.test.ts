import { describe, expect, it } from "vitest";
import {
  ALL_DOWNLOADS_URL,
  MAC_APP_DMG_URL,
  MAC_APP_NEEDS,
  WINDOWS_ARM_URL,
  WINDOWS_UNSIGNED_NOTE,
  WINDOWS_X64_URL,
  desktopAppOffer,
  macAppUrl,
} from "../mac-app";

describe("Get the Mac app", () => {
  it("downloads the latest release's DMG, the website's link too, unless a build names another address", () => {
    expect(MAC_APP_DMG_URL).toBe("https://releases.otterflo.com/desktop/Otterflo.dmg");
    expect(macAppUrl({})).toBe(MAC_APP_DMG_URL);
    expect(macAppUrl({ VITE_MAC_APP_URL: "   " })).toBe(MAC_APP_DMG_URL);
    expect(macAppUrl({ VITE_MAC_APP_URL: " https://downloads.acme.example/Otterflo.dmg " })).toBe("https://downloads.acme.example/Otterflo.dmg");
  });

  it("says plainly that it is for Apple silicon only", () => {
    expect(MAC_APP_NEEDS).toMatch(/Apple silicon/);
    expect(MAC_APP_NEEDS).toMatch(/macOS 13 or later/);
    expect(MAC_APP_NEEDS).toMatch(/Not for Intel Macs/);
  });

  it("is offered in a browser on a Mac, as a drive in Finder, and never inside the app itself", () => {
    expect(desktopAppOffer({}, false, "macos")).toMatchObject({
      label: "Get the Mac app",
      name: "The Mac app",
      url: MAC_APP_DMG_URL,
      downloads: [],
      needs: MAC_APP_NEEDS,
      note: null,
      allDownloads: ALL_DOWNLOADS_URL,
      workspaceLine: "Your workspace as a drive in Finder",
    });
    expect(desktopAppOffer({ VITE_MAC_APP_URL: "https://downloads.acme.example/Otterflo.dmg" }, false, "macos")?.url).toBe("https://downloads.acme.example/Otterflo.dmg");
    for (const os of ["macos", "windows", "linux", "other"] as const) expect(desktopAppOffer({}, true, os)).toBeNull();
  });
});

describe("Get the app on Windows and Linux", () => {
  it("offers the x64 installer on Windows with Arm as a second link, unless the browser said Arm", () => {
    const x64 = desktopAppOffer({}, false, "windows", null)!;
    expect(x64).toMatchObject({ label: "Get the Windows app", name: "The Windows app", url: WINDOWS_X64_URL, needs: "For Windows 11, x64 or Arm." });
    expect(x64.downloads).toEqual([expect.objectContaining({ label: "Arm", url: WINDOWS_ARM_URL })]);
    expect(desktopAppOffer({}, false, "windows", "x86")!.url).toBe(WINDOWS_X64_URL);
    const arm = desktopAppOffer({}, false, "windows", "arm")!;
    expect(arm.url).toBe("https://releases.otterflo.com/desktop/Otterflo_arm64-setup.exe");
    expect(arm.downloads).toEqual([expect.objectContaining({ label: "x64", url: "https://releases.otterflo.com/desktop/Otterflo_x64-setup.exe" })]);
  });

  it("says once that Windows may warn about an unknown publisher, and never on the Mac or Linux", () => {
    expect(desktopAppOffer({}, false, "windows")!.note).toBe(WINDOWS_UNSIGNED_NOTE);
    expect(WINDOWS_UNSIGNED_NOTE).toBe("Windows may warn that the app is from an unknown publisher: choose More info › Run anyway.");
    expect(desktopAppOffer({}, false, "macos")!.note).toBeNull();
    expect(desktopAppOffer({}, false, "linux")!.note).toBeNull();
  });

  it("keeps the Mac's own address for Windows and Linux when a build moves the DMG", () => {
    expect(desktopAppOffer({ VITE_MAC_APP_URL: "https://downloads.acme.example/Otterflo.dmg" }, false, "windows")!.url).toBe(WINDOWS_X64_URL);
  });

  it("lists Linux's .deb, .rpm and AppImage for its architecture, in a menu", () => {
    const x64 = desktopAppOffer({}, false, "linux", null)!;
    expect(x64).toMatchObject({ label: "Get the Linux app", url: null, workspaceLine: "Your workspace as a folder on your computer" });
    expect(x64.downloads.map((download) => [download.label, download.detail, download.url])).toEqual([
      [".deb", "Ubuntu, Debian", "https://releases.otterflo.com/desktop/Otterflo_amd64.deb"],
      [".rpm", "Fedora", "https://releases.otterflo.com/desktop/Otterflo_x86_64.rpm"],
      ["AppImage", "Any other Linux", "https://releases.otterflo.com/desktop/Otterflo_x86_64.AppImage"],
    ]);
    expect(desktopAppOffer({}, false, "linux", "arm")!.downloads.map((download) => download.url)).toEqual([
      "https://releases.otterflo.com/desktop/Otterflo_arm64.deb",
      "https://releases.otterflo.com/desktop/Otterflo_aarch64.rpm",
      "https://releases.otterflo.com/desktop/Otterflo_aarch64.AppImage",
    ]);
  });

  it("offers every download, plainly, when the OS isn't one the app is for", () => {
    expect(desktopAppOffer({}, false, "other")).toMatchObject({ label: "Get the desktop app", url: ALL_DOWNLOADS_URL, downloads: [] });
    expect(ALL_DOWNLOADS_URL).toBe("https://github.com/otterflo/otterflo/releases/latest");
  });
});
