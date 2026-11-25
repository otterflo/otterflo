import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import {
  CODE_LIFETIME_MS,
  canceledLink,
  codeLifetimeMs,
  desktopSignInPath,
  deviceName,
  grantFailure,
  isFramed,
  readDesktopSignIn,
  signedInLink,
} from "../desktop-link";

const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

function link(params: Record<string, string>): string {
  return `?${new URLSearchParams(params).toString()}`;
}

describe("the desktop sign-in link", () => {
  it("reads the challenge, state and device the app sent", () => {
    expect(readDesktopSignIn(link({ challenge, state: "s-1.a_b~c", device: "  Priya’s Mac " }))).toEqual({
      challenge,
      state: "s-1.a_b~c",
      device: "Priya’s Mac",
    });
  });

  it("refuses a link with anything missing, repeated or malformed", () => {
    const ok = { challenge, state: "abc", device: "Priya's Mac" };
    expect(readDesktopSignIn(link(ok))).not.toBeNull();
    for (const broken of [
      { ...ok, challenge: challenge.slice(1) },
      { ...ok, challenge: `${challenge.slice(1)}=` },
      { ...ok, challenge: `${challenge.slice(1)}+` },
      { ...ok, state: "" },
      { ...ok, state: "a b" },
      { ...ok, state: "x".repeat(129) },
      { ...ok, state: "javascript:alert(1)" },
      { ...ok, device: "   " },
      { ...ok, device: "M".repeat(65) },
      { ...ok, device: "Priya's\nMac" },
      { ...ok, device: "Mac‮evil" },
    ]) {
      expect(readDesktopSignIn(link(broken)), JSON.stringify(broken)).toBeNull();
    }
    expect(readDesktopSignIn(`${link(ok)}&state=other`)).toBeNull();
    expect(readDesktopSignIn("")).toBeNull();
  });

  it("counts a device name's characters, not its bytes", () => {
    expect(deviceName("😀".repeat(64))).toBe("😀".repeat(64));
    expect(deviceName("😀".repeat(65))).toBeNull();
    expect(deviceName(42)).toBeNull();
  });

  it("follows the API's rule for characters: no control or reordering ones, joiners in emoji are fine", () => {
    for (const codePoint of [0x00, 0x0a, 0x7f, 0x85, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069]) {
      expect(deviceName(`Priya${String.fromCodePoint(codePoint)}Mac`)).toBeNull();
    }
    expect(deviceName(`Team ${String.fromCodePoint(0x1f469, 0x200d, 0x1f4bb)} Mac`)).not.toBeNull();
  });

  it("comes back to the same page after signing in", () => {
    const request = { challenge, state: "abc", device: "Priya's Mac" };
    const path = desktopSignInPath(request);
    expect(path.startsWith("/desktop/sign-in?")).toBe(true);
    expect(readDesktopSignIn(path.slice(path.indexOf("?")))).toEqual(request);
  });

  it("only ever sends the browser to otterflo://signed-in", () => {
    expect(signedInLink("c0de/+=", "abc")).toBe("otterflo://signed-in?code=c0de%2F%2B%3D&state=abc");
    expect(canceledLink("abc")).toBe("otterflo://signed-in?error=access_denied&state=abc");
  });

  it("knows when it is inside another page's frame", () => {
    const self = {};
    expect(isFramed({ top: self, self })).toBe(false);
    expect(isFramed({ top: {}, self })).toBe(true);
    const crossOrigin = Object.defineProperty({ self }, "top", {
      get() {
        throw new Error("SecurityError");
      },
    }) as { top: unknown; self: unknown };
    expect(isFramed(crossOrigin)).toBe(true);
  });
});

describe("Continue's answer", () => {
  const error = (status: number, code: string) => new ApiError("api", status, code, `${code} message`);

  it("shows the expired state for a used or broken link, and signs in again when the session ended", () => {
    expect(grantFailure(error(409, "conflict"))).toEqual({ kind: "expired" });
    expect(grantFailure(error(400, "invalid"))).toEqual({ kind: "expired" });
    expect(grantFailure(error(401, "unauthorized"))).toEqual({ kind: "signed-out" });
  });

  it("says anything else on the card, so Continue can be tried again", () => {
    expect(grantFailure(error(429, "rate_limited"))).toMatchObject({ kind: "error" });
    expect(grantFailure(error(0, "network_error"))).toEqual({ kind: "error", message: "network_error message" });
    expect(grantFailure("?")).toEqual({ kind: "error", message: "Something went wrong. Try again." });
  });

  it("times the done state by the code's expiry, or 2 minutes when the clocks disagree", () => {
    const now = Date.parse("2026-11-25T10:00:00.000Z");
    expect(codeLifetimeMs("2026-11-25T10:01:30.000Z", now)).toBe(90_000);
    expect(codeLifetimeMs("2026-11-25T09:59:00.000Z", now)).toBe(CODE_LIFETIME_MS);
    expect(codeLifetimeMs("2026-11-25T13:00:00.000Z", now)).toBe(CODE_LIFETIME_MS);
    expect(codeLifetimeMs("not a date", now)).toBe(CODE_LIFETIME_MS);
  });
});
