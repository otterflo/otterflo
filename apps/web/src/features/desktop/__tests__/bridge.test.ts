import { describe, expect, it, vi } from "vitest";
import { bridgeErrorCode, DESKTOP_EVENT, desktopBridge, desktopPrivateFiles, isDesktopBridge, onDesktopChange, readChange, type OtterfloDesktop } from "../bridge";

const METHODS = [
  "accounts",
  "activeAccount",
  "switchAccount",
  "addAccount",
  "signOut",
  "authHeader",
  "drives",
  "setDrive",
  "keepOnThisMac",
  "revealInFinder",
  "claudeCode",
  "connect",
  "disconnect",
  "openIn",
  "syncStatus",
  "pauseSync",
] as const;

export function fakeBridge(overrides: Partial<OtterfloDesktop> = {}): OtterfloDesktop {
  const bridge = Object.fromEntries(METHODS.map((name) => [name, vi.fn(async () => undefined)])) as unknown as OtterfloDesktop;
  return Object.assign(bridge, overrides);
}

describe("bridge detection", () => {
  it("finds the bridge the app defines, with every method of the contract", () => {
    const bridge = fakeBridge();
    expect(isDesktopBridge(bridge)).toBe(true);
    expect(desktopBridge({ otterfloDesktop: bridge })).toBe(bridge);
  });

  it("is missing in a browser, and ignores anything less than the whole bridge", () => {
    expect(desktopBridge({})).toBeNull();
    expect(desktopBridge(undefined)).toBeNull();
    expect(desktopBridge({ otterfloDesktop: "yes" })).toBeNull();
    const partial = { ...fakeBridge(), connect: undefined };
    expect(desktopBridge({ otterfloDesktop: partial })).toBeNull();
    expect(isDesktopBridge(null)).toBe(false);
  });

  it("has private files only in an app with all of their methods", () => {
    const method = vi.fn(async () => undefined);
    const own = { privateFiles: method, addPrivateFiles: method, removePrivateFile: method, notNowPrivateFiles: method, choosePrivateFile: method, showPrivateFile: method };
    const bridge = Object.assign(fakeBridge(), own);
    expect(desktopPrivateFiles(bridge)).toBe(bridge);
    expect(desktopPrivateFiles(fakeBridge())).toBeNull();
    expect(desktopPrivateFiles(Object.assign(fakeBridge(), own, { showPrivateFile: undefined }))).toBeNull();
    expect(desktopPrivateFiles(null)).toBeNull();
  });

  it("reads the refusal code the app rejects with", () => {
    expect(bridgeErrorCode(Object.assign(new Error("Signed out"), { code: "signed_out" }))).toBe("signed_out");
    expect(bridgeErrorCode(new Error("x"))).toBeNull();
    expect(bridgeErrorCode("x")).toBeNull();
  });
});

describe("change events", () => {
  it("checks what the app says changed", () => {
    expect(readChange({ what: "accounts", active: "u2" })).toEqual({ what: "accounts", active: "u2" });
    expect(readChange({ what: "accounts" })).toEqual({ what: "accounts", active: null });
    expect(readChange({ what: "sync" })).toEqual({ what: "sync" });
    expect(readChange({ what: "updates" })).toEqual({ what: "updates" });
    expect(readChange({ what: "private-files" })).toEqual({ what: "private-files" });
    expect(readChange({ what: "navigate", page: "drives" })).toEqual({ what: "navigate", page: "drives" });
    expect(readChange({ what: "navigate", page: "/w/evil" })).toBeNull();
    expect(readChange({ what: "other" })).toBeNull();
    expect(readChange(null)).toBeNull();
  });

  it("calls listeners with each change until they unsubscribe", () => {
    const target = new EventTarget();
    const seen: unknown[] = [];
    const stop = onDesktopChange((change) => seen.push(change), target);
    target.dispatchEvent(new CustomEvent(DESKTOP_EVENT, { detail: { what: "drives" } }));
    target.dispatchEvent(new CustomEvent(DESKTOP_EVENT, { detail: { what: "nonsense" } }));
    stop();
    target.dispatchEvent(new CustomEvent(DESKTOP_EVENT, { detail: { what: "sync" } }));
    expect(seen).toEqual([{ what: "drives" }]);
  });
});
