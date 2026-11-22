import { describe, expect, it } from "vitest";
import {
  inviteExpiry,
  inviteView,
  maskEmail,
  previewFromBetterAuth,
  problemFromBetterAuth,
  unavailableText,
  type InvitePreview,
} from "../invite";

const now = new Date("2026-11-22T12:00:00.000Z");
const inDays = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();

const pending: InvitePreview = {
  id: "inv-1",
  status: "pending",
  expiresAt: inDays(7),
  role: "member",
  workspace: { id: "ws-1", name: "Northwind" },
  invitedBy: { name: "Priya Shah" },
  forYou: true,
};

const me = { email: "alex@northwind.co", workspaceIds: ["ws-9"] };

describe("which state the invite page shows", () => {
  it("waits for the person and the invite", () => {
    expect(inviteView({ me: undefined, preview: undefined, problem: null }).kind).toBe("loading");
    expect(inviteView({ me, preview: undefined, problem: null }).kind).toBe("loading");
  });

  it("asks people who are signed out to sign in first", () => {
    expect(inviteView({ me: null, preview: undefined, problem: null }).kind).toBe("signed_out");
    expect(inviteView({ me, preview: null, problem: "signed_out" }).kind).toBe("signed_out");
  });

  it("sends members straight to the workspace", () => {
    expect(inviteView({ me: { ...me, workspaceIds: ["ws-1"] }, preview: pending, problem: null })).toEqual({
      kind: "member",
      workspaceId: "ws-1",
    });
    expect(inviteView({ me, preview: { ...pending, alreadyMember: true }, problem: null }).kind).toBe("member");
  });

  it("says when the invite is for another address", () => {
    expect(inviteView({ me, preview: null, problem: "not_for_you" }).kind).toBe("not_for_you");
    expect(inviteView({ me, preview: { ...pending, forYou: false, emailHint: "a•••@northwind.co" }, problem: null }).kind).toBe(
      "not_for_you",
    );
  });

  it("says when the invite can't be used any more", () => {
    expect(inviteView({ me, preview: null, problem: "unavailable" })).toEqual({ kind: "unavailable", preview: null, status: null });
    expect(inviteView({ me, preview: { ...pending, status: "canceled" }, problem: null })).toMatchObject({
      kind: "unavailable",
      status: "canceled",
    });
    expect(inviteView({ me, preview: { ...pending, expiresAt: "2020-01-01T00:00:00.000Z" }, problem: null })).toMatchObject({
      kind: "unavailable",
      status: "expired",
    });
  });

  it("shows a pending invite meant for the person", () => {
    expect(inviteView({ me, preview: pending, problem: null })).toEqual({ kind: "ready", preview: pending, email: me.email });
  });
});

describe("Better Auth's invitation", () => {
  it("becomes a preview for its recipient", () => {
    const preview = previewFromBetterAuth(
      {
        id: "inv-1",
        email: "alex@northwind.co",
        role: "admin",
        organizationId: "ws-1",
        organizationName: "Northwind",
        organizationSlug: "northwind",
        inviterEmail: "priya@northwind.co",
        status: "pending",
        expiresAt: new Date("2026-11-29T12:00:00.000Z"),
      },
      ["ws-1"],
    );
    expect(preview).toMatchObject({
      status: "pending",
      role: "admin",
      workspace: { id: "ws-1", name: "Northwind" },
      invitedBy: { name: "priya@northwind.co" },
      forYou: true,
      alreadyMember: true,
      expiresAt: "2026-11-29T12:00:00.000Z",
    });
    expect(preview.teams).toBeUndefined();
  });

  it("errors become problems the page explains", () => {
    expect(problemFromBetterAuth({ status: 401 })).toBe("signed_out");
    expect(problemFromBetterAuth({ status: 403, code: "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION" })).toBe("not_for_you");
    expect(problemFromBetterAuth({ status: 400 })).toBe("unavailable");
    expect(problemFromBetterAuth(null)).toBe("unavailable");
  });
});

describe("invite copy", () => {
  it("masks the invited address", () => {
    expect(maskEmail("alex@northwind.co")).toBe("a•••@northwind.co");
    expect(maskEmail("a•••@northwind.co")).toBe("a•••@northwind.co");
  });

  it("says when the invite expires", () => {
    expect(inviteExpiry(inDays(7), now)).toBe("Invite expires in 7 days");
    expect(inviteExpiry(inDays(1), now)).toBe("Invite expires tomorrow");
    expect(inviteExpiry(new Date(now.getTime() + 5 * 3_600_000).toISOString(), now)).toBe("Invite expires in 5 hours");
    expect(inviteExpiry(inDays(-1), now)).toBeNull();
    expect(inviteExpiry(null, now)).toBeNull();
  });

  it("explains why an invite can't be used, naming who to ask when known", () => {
    expect(unavailableText("expired", "Priya Shah")).toBe("This invite has expired. Ask Priya Shah for a new one.");
    expect(unavailableText(null, null)).toBe(
      "This invite has expired or was already used. Ask the person who invited you for a new one.",
    );
    expect(unavailableText("accepted", "Priya Shah")).toBe("This invite has been used already.");
  });
});
