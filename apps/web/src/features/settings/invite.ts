/**
 * The accept-invite page (W25, /invite/:id): what an invite says (`GET /v1/invitations/:id`, which
 * works signed out; contracts/product-api.md, "Invite preview"), and which state to show.
 */
import type { AgentKind } from "@/lib/agents";
import type { TeamColor } from "@/lib/api/types";

export type InviteStatus = "pending" | "accepted" | "canceled" | "rejected" | "expired";

export interface InvitePreview {
  id: string;
  /** A pending invite past `expiresAt` comes as `expired`. */
  status: InviteStatus;
  expiresAt: string | null;
  role: string | null;
  workspace: { id: string; name: string; slug?: string | null };
  invitedBy: { name: string; image?: string | null } | null;
  /** The invited address, masked: "a•••@northwind.example". */
  emailHint?: string | null;
  /** The signed-in person is the one invited. False signed out. */
  forYou: boolean;
  /** The signed-in person is in the workspace already. False signed out. */
  alreadyMember: boolean;
  /** Only for the invitee, while pending: the teams they join, General first. */
  teams?: { id: string; name: string; color: TeamColor; icon?: string | null; isGeneral?: boolean }[];
  /** Only for the invitee, while pending: the workspace's people, longest-standing first. */
  people?: { count: number; sample: { name: string; image?: string | null }[] };
  /** Only for the invitee, while pending: the agents that work on its tasks, the built-in one first. */
  agents?: { count: number; sample: { id: string; name: string; logo?: string | null; kind?: AgentKind; builtIn?: boolean }[] };
}

/** Why an invite couldn't be read: no such invite, too many tries, or something else went wrong. */
export type InviteProblem = { kind: "not_found" } | { kind: "rate_limited"; message: string } | { kind: "failed"; message: string };

/** "a•••@northwind.example" from an address; hints pass through. */
export function maskEmail(email: string): string {
  if (email.includes("•")) return email;
  const at = email.indexOf("@");
  if (at < 1) return email;
  return `${email.charAt(0)}•••${email.slice(at)}`;
}

export type InviteView =
  | { kind: "loading" }
  | { kind: "signed_out"; preview: InvitePreview }
  | { kind: "member"; workspaceId: string }
  | { kind: "not_for_you"; preview: InvitePreview; email: string }
  | { kind: "unavailable"; preview: InvitePreview | null; status: InviteStatus | null }
  | { kind: "problem"; problem: Exclude<InviteProblem, { kind: "not_found" }> }
  | { kind: "ready"; preview: InvitePreview; email: string };

/**
 * Which state the page shows. Someone already in the workspace goes straight in. An invite that
 * can't be used any more says why, signed in or not. Signed out, it asks them to sign in; signed
 * in as someone else, it says who it's for; otherwise it's the invite itself.
 */
export function inviteView(input: {
  /** undefined while loading, null when signed out. */
  me: { email: string; workspaceIds: readonly string[] } | null | undefined;
  /** undefined while loading. */
  preview: InvitePreview | undefined;
  problem: InviteProblem | null;
  now?: Date;
}): InviteView {
  const { me, preview, problem, now = new Date() } = input;
  if (problem?.kind === "not_found") return { kind: "unavailable", preview: null, status: null };
  if (problem) return { kind: "problem", problem };
  if (me === undefined || preview === undefined) return { kind: "loading" };
  if (me && (preview.alreadyMember || me.workspaceIds.includes(preview.workspace.id))) {
    return { kind: "member", workspaceId: preview.workspace.id };
  }
  const expired = preview.status === "pending" && preview.expiresAt !== null && new Date(preview.expiresAt).getTime() <= now.getTime();
  if (preview.status !== "pending" || expired) return { kind: "unavailable", preview, status: expired ? "expired" : preview.status };
  if (me === null) return { kind: "signed_out", preview };
  if (!preview.forYou) return { kind: "not_for_you", preview, email: me.email };
  return { kind: "ready", preview, email: me.email };
}

/** "Invite expires in 7 days", from the time it ends. */
export function inviteExpiry(expiresAt: string | null, now: Date = new Date()): string | null {
  if (!expiresAt) return null;
  const left = new Date(expiresAt).getTime() - now.getTime();
  if (left <= 0) return null;
  const hours = Math.ceil(left / 3_600_000);
  if (hours < 24) return hours === 1 ? "Invite expires in 1 hour" : `Invite expires in ${hours} hours`;
  const days = Math.round(left / 86_400_000);
  return days === 1 ? "Invite expires tomorrow" : `Invite expires in ${days} days`;
}

/**
 * Why an invite can't be used, in one line: expired, canceled, used already (accepted or
 * declined), or a link that points at no invite (`status` null).
 */
export function unavailableText(status: InviteStatus | null, inviter: string | null): string {
  const ask = inviter ? `Ask ${inviter} for a new one.` : "Ask the person who invited you for a new one.";
  switch (status) {
    case "expired":
      return `This invite has expired. ${ask}`;
    case "canceled":
      return `This invite was canceled. ${ask}`;
    case "accepted":
    case "rejected":
      return `This invite has been used already. ${ask}`;
    default:
      return `This invite link doesn't work. ${ask}`;
  }
}
