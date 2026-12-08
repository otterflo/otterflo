import { describe, expect, it, vi } from "vitest";
import {
  MAC_PLATFORM,
  browserArch,
  browserArchAsked,
  browserOs,
  desktopPlatform,
  guessPlatform,
  localPath,
  pathName,
  readPlatform,
  revealLabel,
  signOutLine,
  trashName,
} from "../platform";

const WINDOWS_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const MAC_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15";
const LINUX_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const LINUX_ARM_AGENT = "Mozilla/5.0 (X11; Linux aarch64; rv:145.0) Gecko/20100101 Firefox/145.0";
const IPAD_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";
const ANDROID_AGENT = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";

describe("the computer the app runs on", () => {
  it("is the Mac for an app from before platform(), with drives and Finder", async () => {
    expect(MAC_PLATFORM).toEqual({ os: "macos", arch: "aarch64", drives: true, fileManager: "Finder" });
    expect(await desktopPlatform({})).toEqual(MAC_PLATFORM);
    expect(await desktopPlatform(null)).toEqual(MAC_PLATFORM);
  });

  it("reads what a Windows or Linux app says: no drives, its own file manager", async () => {
    const windows = { os: "windows", arch: "x86_64", drives: false, fileManager: "File Explorer" } as const;
    expect(await desktopPlatform({ platform: vi.fn(async () => windows) })).toEqual(windows);
    expect(readPlatform({ os: "linux", arch: "aarch64", drives: false, fileManager: "Files" })).toEqual({ os: "linux", arch: "aarch64", drives: false, fileManager: "Files" });
  });

  it("fills in what an answer leaves out, and takes anything unreadable for the Mac", () => {
    expect(readPlatform({ os: "windows" })).toEqual({ os: "windows", arch: "x86_64", drives: false, fileManager: "File Explorer" });
    expect(readPlatform({ os: "linux", fileManager: "  " })).toMatchObject({ drives: false, fileManager: "Files" });
    expect(readPlatform({ os: "beos" })).toEqual(MAC_PLATFORM);
    expect(readPlatform(null)).toEqual(MAC_PLATFORM);
    expect(readPlatform("windows")).toEqual(MAC_PLATFORM);
  });

  it("goes by the window's own browser when the app's answer fails", async () => {
    const failing = { platform: vi.fn(async () => Promise.reject(new Error("nope"))) };
    expect(await desktopPlatform(failing, { userAgent: WINDOWS_AGENT })).toMatchObject({ os: "windows", drives: false, fileManager: "File Explorer" });
    expect(await desktopPlatform(failing, { userAgent: MAC_AGENT })).toEqual(MAC_PLATFORM);
  });

  it("guesses from the window's browser until the app answers, so Windows never flashes the Mac's drives", () => {
    expect(guessPlatform({ userAgent: WINDOWS_AGENT, platform: "Win32" })).toEqual({ os: "windows", arch: "x86_64", drives: false, fileManager: "File Explorer" });
    expect(guessPlatform({ userAgent: LINUX_ARM_AGENT })).toEqual({ os: "linux", arch: "aarch64", drives: false, fileManager: "Files" });
    expect(guessPlatform({ userAgent: MAC_AGENT })).toEqual(MAC_PLATFORM);
    expect(guessPlatform(undefined)).toEqual(MAC_PLATFORM);
  });
});

describe("the browser's OS and processor", () => {
  it("reads userAgentData's platform first, then the user agent", () => {
    expect(browserOs({ userAgentData: { platform: "Windows" }, userAgent: MAC_AGENT })).toBe("windows");
    expect(browserOs({ userAgentData: { platform: "macOS" } })).toBe("macos");
    expect(browserOs({ userAgentData: { platform: "Linux" } })).toBe("linux");
    expect(browserOs({ userAgentData: { platform: "Chrome OS" } })).toBe("other");
    expect(browserOs({ userAgentData: { platform: "" }, userAgent: LINUX_AGENT })).toBe("linux");
    expect(browserOs({ userAgent: WINDOWS_AGENT })).toBe("windows");
    expect(browserOs({ userAgent: MAC_AGENT, platform: "MacIntel" })).toBe("macos");
    expect(browserOs({ userAgent: LINUX_AGENT })).toBe("linux");
  });

  it("offers no desktop app to phones and tablets", () => {
    expect(browserOs({ userAgent: IPAD_AGENT, platform: "MacIntel" })).toBe("other");
    expect(browserOs({ userAgent: ANDROID_AGENT, platform: "Linux armv8l" })).toBe("other");
    expect(browserOs(undefined)).toBe("other");
  });

  it("trusts a processor only when the browser says it plainly; Windows' x64 never counts", () => {
    expect(browserArch({ userAgent: LINUX_ARM_AGENT })).toBe("arm");
    expect(browserArch({ userAgent: LINUX_AGENT })).toBe("x86");
    expect(browserArch({ userAgent: WINDOWS_AGENT })).toBeNull();
    expect(browserArch(undefined)).toBeNull();
  });

  it("asks Chromium's high-entropy hint, and copes with browsers without it", async () => {
    const ask = (architecture: string) => ({ userAgentData: { platform: "Windows", getHighEntropyValues: vi.fn(async () => ({ architecture })) } });
    expect(await browserArchAsked(ask("arm"))).toBe("arm");
    expect(await browserArchAsked(ask("x86"))).toBe("x86");
    expect(await browserArchAsked(ask(""))).toBeNull();
    expect(await browserArchAsked({ userAgent: WINDOWS_AGENT })).toBeNull();
    expect(await browserArchAsked({ userAgentData: { getHighEntropyValues: vi.fn(async () => Promise.reject(new Error("denied"))) } })).toBeNull();
  });
});

describe("words and paths per computer", () => {
  it("names the file manager and the trash", () => {
    expect(revealLabel(MAC_PLATFORM)).toBe("Show in Finder");
    expect(revealLabel({ fileManager: "File Explorer" })).toBe("Show in File Explorer");
    expect(revealLabel({ fileManager: "Files" })).toBe("Show in Files");
    expect(trashName({ os: "windows" })).toBe("Recycle Bin");
    expect(trashName({ os: "linux" })).toBe("Trash");
    expect(trashName({ os: "macos" })).toBe("Trash");
  });

  it("joins a path inside a folder with the folder's own separator", () => {
    expect(localPath("/Users/alex/Code/acme", "/Sales/q3.md")).toBe("/Users/alex/Code/acme/Sales/q3.md");
    expect(localPath("/Users/alex/Code/acme/", ".otterflo/your-files/AGENTS.md")).toBe("/Users/alex/Code/acme/.otterflo/your-files/AGENTS.md");
    expect(localPath("C:\\Users\\alex\\Otterflo\\acme", "/Sales/q3.md")).toBe("C:\\Users\\alex\\Otterflo\\acme\\Sales\\q3.md");
    expect(localPath("C:\\Users\\alex\\Otterflo\\acme\\", ".otterflo/your-files/AGENTS.md")).toBe("C:\\Users\\alex\\Otterflo\\acme\\.otterflo\\your-files\\AGENTS.md");
    expect(localPath("/home/alex/Otterflo/acme", "/")).toBe("/home/alex/Otterflo/acme");
  });

  it("reads a folder's name from either kind of path", () => {
    expect(pathName("~/Code/acme")).toBe("acme");
    expect(pathName("C:\\Users\\alex\\Otterflo\\acme")).toBe("acme");
    expect(pathName("/home/alex/Otterflo/acme/")).toBe("acme");
  });

  it("says what signing out takes off this computer: drives on the Mac, folders' syncing elsewhere", () => {
    expect(signOutLine(MAC_PLATFORM)).toContain("drives and Claude Code connections");
    expect(signOutLine({ drives: false })).toContain("folders syncing");
    expect(signOutLine({ drives: false }, "its")).toBe("Its folders stop syncing, and its Claude Code connections leave this computer.");
  });
});
