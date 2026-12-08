import { describe, expect, it } from "vitest";
import { AuthError, authCall, connectProblem, DEVICES_UNAVAILABLE, devicesLine, disconnectProblem, lastActiveLabel, type Device } from "../account";

const now = new Date("2026-11-23T15:00:00");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const device = (name: string, lastActiveAt: string | null, current = false): Device => ({ name, lastActiveAt, current });

describe("devices", () => {
  it("says when a device was last active only as finely as the API knows it", () => {
    expect(lastActiveLabel(daysAgo(0), now)).toBe("today");
    expect(lastActiveLabel(daysAgo(1), now)).toBe("yesterday");
    expect(lastActiveLabel(daysAgo(5), now)).toBe("Nov 18");
    expect(lastActiveLabel("2025-12-30T10:00:00", now)).toBe("Dec 30, 2025");
    expect(lastActiveLabel(null, now)).toBeNull();
  });

  it("counts the API's devices, this browser first, the others with when they were last active", () => {
    const line = devicesLine(
      {
        count: 3,
        devices: [
          device("Chrome on macOS", daysAgo(0), true),
          device("Safari on iPhone", daysAgo(1)),
          device("the Otterflo app", daysAgo(5)),
        ],
      },
      now,
    );
    expect(line).toEqual({
      title: "Signed in on 3 devices",
      detail: "This browser, Safari on iPhone (yesterday) and the Otterflo app (Nov 18)",
      others: 2,
    });
  });

  it("says one device when it's only this browser, so there's no one to sign out", () => {
    expect(devicesLine({ count: 1, devices: [device("Chrome on macOS", daysAgo(0), true)] }, now)).toEqual({
      title: "Signed in on 1 device",
      detail: "This browser",
      others: 0,
    });
  });

  it("keeps the row when the list can't be read", () => {
    expect(DEVICES_UNAVAILABLE).toEqual({ title: "Signed-in devices", detail: "Couldn't load the list" });
  });
});

describe("Better Auth calls", () => {
  it("throw the refusal with its sentence and code", async () => {
    await expect(authCall(Promise.resolve({ data: { ok: true }, error: null }))).resolves.toEqual({ ok: true });
    const refused = authCall(
      Promise.resolve({ data: null, error: { code: "FAILED_TO_UNLINK_LAST_ACCOUNT", message: "You can't unlink your last account", status: 400 } }),
    );
    await expect(refused).rejects.toBeInstanceOf(AuthError);
    await expect(refused).rejects.toMatchObject({ code: "FAILED_TO_UNLINK_LAST_ACCOUNT", message: "You can't unlink your last account" });
  });
});

describe("disconnecting Google", () => {
  const notFresh = new AuthError({ code: "SESSION_NOT_FRESH", message: "Session is not fresh", status: 403 });

  it("explains why Google can't be disconnected yet, and passes other refusals through", () => {
    expect(disconnectProblem(notFresh)).toBe("For your security, sign in again before you disconnect Google.");
    const lastWay = new AuthError({ code: "FAILED_TO_UNLINK_LAST_ACCOUNT", message: "You can't unlink your last account" });
    expect(disconnectProblem(lastWay)).toBe(lastWay.message);
    expect(disconnectProblem(notFresh, "Microsoft")).toBe("For your security, sign in again before you disconnect Microsoft.");
  });

  it("says why connecting Google or Microsoft didn't finish", () => {
    expect(connectProblem(null, "Microsoft", "alex@acme.example")).toBeNull();
    expect(connectProblem("access_denied", "Microsoft", "alex@acme.example")).toBeNull();
    expect(connectProblem("email_does_not_match", "Microsoft", "alex@acme.example")).toBe("Pick the Microsoft account that uses alex@acme.example.");
    expect(connectProblem("account_already_linked_to_different_user", "Google", "alex@acme.example")).toBe(
      "That Google account already signs in to another Otterflo account.",
    );
    expect(connectProblem("unable_to_link_account", "Microsoft", "alex@acme.example")).toBe("Couldn't connect Microsoft. Try again.");
  });
});
