import { describe, expect, it } from "vitest";
import type { GithubAccount, GithubAccountConnection } from "../types";
import { callbackErrorText, connectedOnText, githubCardState, unavailableText } from "../words";

const connection: GithubAccountConnection = {
  login: "alexmorgan",
  name: "Alex Morgan",
  avatarUrl: null,
  githubUserId: "583231",
  connectedAt: "2026-12-17T12:00:00Z",
  status: "active",
  statusReason: null,
};
const account = (patch: Partial<GithubAccount>): GithubAccount => ({ available: true, reason: null, provider: "direct", connection: null, ...patch });

describe("the GitHub card's state", () => {
  it("is connected, not connected, needing to reconnect or not available", () => {
    expect(githubCardState(account({ connection }))).toBe("connected");
    expect(githubCardState(account({}))).toBe("not_connected");
    expect(githubCardState(account({ connection: { ...connection, status: "needs_reconnect", statusReason: "revoked" } }))).toBe("needs_reconnect");
    expect(githubCardState(account({ available: false, reason: "github_not_set_up", provider: null }))).toBe("unavailable");
  });

  it("keeps an active link connected when sign-in is unavailable, so Disconnect stays", () => {
    expect(githubCardState(account({ available: false, reason: "cloud_unreachable", connection }))).toBe("connected");
  });

  it("says why when a link that ended can't be connected again here", () => {
    const ended = { ...connection, status: "needs_reconnect" as const, statusReason: "expired" as const };
    expect(githubCardState(account({ available: false, reason: "service_off", connection: ended }))).toBe("unavailable");
  });
});

describe("the card's words", () => {
  it("gives each reason sign-in isn't available its sentence", () => {
    expect(unavailableText("github_not_set_up")).toBe("GitHub isn't set up on this server.");
    expect(unavailableText("no_oauth_client")).toBe("Ask your server's admin to add the GitHub App's client ID and secret.");
    expect(unavailableText("service_off")).toBe("Otterflo Cloud's GitHub service is off for this server.");
    expect(unavailableText("cloud_unreachable")).toBe("Otterflo Cloud can't be reached right now.");
    expect(unavailableText(null)).toBe("GitHub sign-in isn't available on this server.");
  });

  it("words each callback error, and an unknown code as `failed`", () => {
    expect(callbackErrorText("denied")).toBe("GitHub wasn't connected: you canceled on GitHub.");
    expect(callbackErrorText("expired")).toBe("That took too long. Connect GitHub again.");
    expect(callbackErrorText("wrong_person")).toBe("You came back signed in as someone else. Sign in as the person who started, then connect again.");
    expect(callbackErrorText("github_account_in_use")).toBe("That GitHub account is connected to another Otterflo account here. Disconnect it there first.");
    expect(callbackErrorText("github_unavailable")).toBe("GitHub didn't answer. Try again in a minute.");
    expect(callbackErrorText("failed")).toBe("GitHub couldn't be connected. Try again.");
    expect(callbackErrorText("toString")).toBe("GitHub couldn't be connected. Try again.");
    expect(callbackErrorText(null)).toBe("GitHub couldn't be connected. Try again.");
  });

  it("says when it was connected: month and day, with the year when it isn't this year's", () => {
    const now = new Date("2026-12-20T12:00:00Z");
    expect(connectedOnText("2026-12-17T12:00:00Z", now)).toBe("Connected Dec 17");
    expect(connectedOnText("2025-06-03T12:00:00Z", now)).toBe("Connected Jun 3, 2025");
    expect(connectedOnText("not a date", now)).toBe("Connected");
  });
});
