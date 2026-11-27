import { describe, expect, it } from "vitest";
import { inviteExpiry, inviteView, maskEmail, unavailableText, type InvitePreview } from "../invite";

const now = new Date("2026-11-22T12:00:00.000Z");
const inDays = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();

const pending: InvitePreview = {
  id: "inv-1",
  status: "pending",
  expiresAt: inDays(7),
  role: "member",
  workspace: { id: "ws-1", name: "Northwind", slug: "northwind" },
  invitedBy: { name: "Alex Morgan", image: null },
  emailHint: "a•••@northwind.example",
  forYou: true,
  alreadyMember: false,
};
/** What the API sends someone signed out: no session, so neither for them nor a member. */
const signedOutPreview: InvitePreview = { ...pending, forYou: false };

const me = { email: "jordan@northwind.example", workspaceIds: ["ws-9"] };
const view = (input: Partial<Parameters<typeof inviteView>[0]>) =>
  inviteView({ me, preview: pending, problem: null, now, ...input });

describe("which state the invite page shows", () => {
  it("waits for the person and the invite", () => {
    expect(view({ me: undefined }).kind).toBe("loading");
    expect(view({ preview: undefined }).kind).toBe("loading");
  });

  it("shows people who are signed out who the invite is for, and asks them to sign in", () => {
    expect(view({ me: null, preview: signedOutPreview })).toEqual({ kind: "signed_out", preview: signedOutPreview });
  });

  it("sends members straight to the workspace, whatever became of the invite", () => {
    expect(view({ me: { ...me, workspaceIds: ["ws-1"] } })).toEqual({ kind: "member", workspaceId: "ws-1" });
    expect(view({ preview: { ...pending, status: "accepted", alreadyMember: true } })).toEqual({ kind: "member", workspaceId: "ws-1" });
  });

  it("says when the invite is for another address", () => {
    expect(view({ preview: { ...pending, forYou: false } })).toMatchObject({ kind: "not_for_you", email: me.email });
  });

  it("says why an invite can't be used, signed in or out: expired, canceled or used", () => {
    for (const status of ["expired", "canceled", "accepted", "rejected"] as const) {
      expect(view({ preview: { ...pending, status } })).toMatchObject({ kind: "unavailable", status });
      expect(view({ me: null, preview: { ...signedOutPreview, status } })).toMatchObject({ kind: "unavailable", status });
    }
    // Past its time before the server says so.
    expect(view({ preview: { ...pending, expiresAt: inDays(-1) } })).toMatchObject({ kind: "unavailable", status: "expired" });
  });

  it("says a link that points at no invite doesn't work", () => {
    expect(view({ preview: undefined, problem: { kind: "not_found" } })).toEqual({ kind: "unavailable", preview: null, status: null });
  });

  it("says to wait after too many tries, and offers another go when loading failed", () => {
    const limited = { kind: "rate_limited" as const, message: "Too many tries. Wait a minute, then try again." };
    expect(view({ preview: undefined, problem: limited })).toEqual({ kind: "problem", problem: limited });
    const failed = { kind: "failed" as const, message: "Can't reach Otterflo. Check your connection." };
    expect(view({ me: null, preview: undefined, problem: failed })).toEqual({ kind: "problem", problem: failed });
  });

  it("shows a pending invite meant for the person", () => {
    expect(view({})).toEqual({ kind: "ready", preview: pending, email: me.email });
  });
});

describe("invite details", () => {
  it("masks the invited address", () => {
    expect(maskEmail("jordan@northwind.example")).toBe("j•••@northwind.example");
    expect(maskEmail("j•••@northwind.example")).toBe("j•••@northwind.example");
  });

  it("says when the invite expires", () => {
    expect(inviteExpiry(inDays(7), now)).toBe("Invite expires in 7 days");
    expect(inviteExpiry(inDays(1), now)).toBe("Invite expires tomorrow");
    expect(inviteExpiry(new Date(now.getTime() + 3_600_000).toISOString(), now)).toBe("Invite expires in 1 hour");
    expect(inviteExpiry(inDays(-1), now)).toBeNull();
  });

  it("has a message each for expired, canceled, used and unknown invites, naming who to ask when known", () => {
    expect(unavailableText("expired", "Alex Morgan")).toBe("This invite has expired. Ask Alex Morgan for a new one.");
    expect(unavailableText("canceled", "Alex Morgan")).toBe("This invite was canceled. Ask Alex Morgan for a new one.");
    expect(unavailableText("accepted", null)).toBe("This invite has been used already. Ask the person who invited you for a new one.");
    expect(unavailableText("rejected", null)).toBe(unavailableText("accepted", null));
    expect(unavailableText(null, null)).toBe("This invite link doesn't work. Ask the person who invited you for a new one.");
  });
});
