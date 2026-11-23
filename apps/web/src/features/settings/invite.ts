/**
 * The accept-invite page (W25, /invite/:id): what an invite says, and which state to show.
 *
 * The API is adding `GET /v1/invitations/:id`, a preview that works signed out. Until it
 * serves one, the page reads Better Auth's `getInvitation`, which needs the invitee signed in,
 * says nothing about the inviter but their email, and answers the same "not found" for an
 * expired, cancelled or used invite. The rows only the preview can fill (teams, people,
 * agents) stay hidden until then.
 */
import type { AgentKind } from "@/lib/agents";
import type { TeamColor } from "@/lib/api/types";

export type InviteStatus = "pending" | "accepted" | "canceled" | "rejected" | "expired";

export interface InvitePreview {
  id: string;
  status: InviteStatus;
  expiresAt: string | null;
  role: string | null;
  workspace: { id: string | null; name: string; slug?: string | null } | null;
  invitedBy: { name: string; image?: string | null } | null;
  /** The invited address, masked: "a•••@northwind.co". */
  emailHint?: string | null;
  /** The signed-in person is the one invited. */
  forYou?: boolean;
  /** The signed-in person is already in the workspace. */
  alreadyMember?: boolean;
  /** `icon` draws each team's square (lib/teams), as the teams list has it. */
  teams?: { id: string; name: string; color: TeamColor; icon?: string | null; isGeneral?: boolean }[];
  people?: { count: number; sample: { name: string; image?: string | null }[] };
  /** Each sample as the agents list has it: its `logo` draws its mark (lib/agents). */
  agents?: { count: number; sample: { id: string; name: string; logo?: string | null; kind?: AgentKind; builtIn?: boolean }[] };
}

/** Better Auth's invitation, from `organization.getInvitation`. */
export interface BetterAuthInvitation {
  id: string;
  email: string;
  role: string;
  organizationId: string;
  organizationName: string;
  organizationSlug?: string | null;
  inviterEmail?: string | null;
  status: string;
  expiresAt: string | Date;
}

/** Why an invite couldn't be read. */
export type InviteProblem = "signed_out" | "not_for_you" | "unavailable";

/** Better Auth's answer, made into a preview. It only answers the invitee, so it is for them. */
export function previewFromBetterAuth(invitation: BetterAuthInvitation, myWorkspaceIds: readonly string[]): InvitePreview {
  const expiresAt = new Date(invitation.expiresAt).toISOString();
  return {
    id: invitation.id,
    status: invitation.status === "pending" ? "pending" : (invitation.status as InviteStatus),
    expiresAt,
    role: invitation.role,
    workspace: { id: invitation.organizationId, name: invitation.organizationName, slug: invitation.organizationSlug ?? null },
    // Better Auth has only the inviter's email; it stands in for their name, rather than a guess.
    invitedBy: invitation.inviterEmail ? { name: invitation.inviterEmail } : null,
    forYou: true,
    alreadyMember: myWorkspaceIds.includes(invitation.organizationId),
  };
}

/** Better Auth's error, as a problem the page can explain. */
export function problemFromBetterAuth(error: { status?: number; code?: string } | null | undefined): InviteProblem {
  if (error?.status === 401) return "signed_out";
  if (error?.status === 403 || error?.code === "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION") return "not_for_you";
  return "unavailable";
}

/** "a•••@northwind.co" from an address; hints pass through. */
export function maskEmail(email: string): string {
  if (email.includes("•")) return email;
  const at = email.indexOf("@");
  if (at < 1) return email;
  return `${email.charAt(0)}•••${email.slice(at)}`;
}

export type InviteView =
  | { kind: "loading" }
  | { kind: "signed_out"; preview: InvitePreview | null }
  | { kind: "member"; workspaceId: string }
  | { kind: "not_for_you"; preview: InvitePreview | null; email: string }
  | { kind: "unavailable"; preview: InvitePreview | null; status: InviteStatus | null }
  | { kind: "ready"; preview: InvitePreview; email: string };

/**
 * Which state the page shows: signed out (sign in first), already a member (straight in), an
 * invite for another address, one that can't be used any more, or the invite itself.
 */
export function inviteView(input: {
  /** undefined while loading, null when signed out. */
  me: { email: string; workspaceIds: readonly string[] } | null | undefined;
  preview: InvitePreview | null | undefined;
  problem: InviteProblem | null;
}): InviteView {
  const { me, preview, problem } = input;
  if (me === undefined) return { kind: "loading" };
  if (me === null || problem === "signed_out") return { kind: "signed_out", preview: preview ?? null };
  if (preview === undefined && problem === null) return { kind: "loading" };
  const workspaceId = preview?.workspace?.id ?? null;
  if (workspaceId && (preview?.alreadyMember || me.workspaceIds.includes(workspaceId))) return { kind: "member", workspaceId };
  if (problem === "not_for_you" || preview?.forYou === false) {
    return { kind: "not_for_you", preview: preview ?? null, email: me.email };
  }
  if (problem === "unavailable" || !preview || preview.status !== "pending") {
    return { kind: "unavailable", preview: preview ?? null, status: preview?.status ?? null };
  }
  if (preview.expiresAt && new Date(preview.expiresAt).getTime() <= Date.now()) {
    return { kind: "unavailable", preview, status: "expired" };
  }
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

/** Why an invite can't be used, in one line: "This invite has expired. Ask Priya for a new one." */
export function unavailableText(status: InviteStatus | null, inviter: string | null): string {
  const ask = inviter ? `Ask ${inviter} for a new one.` : "Ask the person who invited you for a new one.";
  switch (status) {
    case "expired":
      return `This invite has expired. ${ask}`;
    case "canceled":
      return `This invite was cancelled. ${ask}`;
    case "accepted":
      return "This invite has been used already.";
    case "rejected":
      return `This invite was declined. ${ask}`;
    default:
      return `This invite has expired or was already used. ${ask}`;
  }
}
