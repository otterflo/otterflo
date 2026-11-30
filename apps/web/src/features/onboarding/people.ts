/**
 * W58's rules: colleagues already on Otterflo with the same verified domain, ticked with the team
 * each joins, and addresses typed on any domain. Inviting is the invitations API as everywhere
 * (`POST /v1/workspaces/:id/invitations`), one call per person.
 */
import type { CreateInvitationInput, InvitationRole } from "@/lib/api/types";
import type { Colleague } from "./types";

export interface ColleaguePick {
  userId: string;
  checked: boolean;
  /** A team besides General, or null for General only. */
  teamId: string | null;
}

export function initialPicks(colleagues: readonly Colleague[]): ColleaguePick[] {
  return colleagues.map((colleague) => ({ userId: colleague.userId, checked: true, teamId: null }));
}

export function setPick(picks: readonly ColleaguePick[], userId: string, change: Partial<Omit<ColleaguePick, "userId">>): ColleaguePick[] {
  return picks.map((pick) => (pick.userId === userId ? { ...pick, ...change } : pick));
}

/** One invitation per ticked colleague and per typed address; an address typed twice goes once. */
export function invitations(colleagues: readonly Colleague[], picks: readonly ColleaguePick[], emails: readonly string[], role: InvitationRole): CreateInvitationInput[] {
  const seen = new Set<string>();
  const out: CreateInvitationInput[] = [];
  for (const pick of picks) {
    if (!pick.checked) continue;
    const colleague = colleagues.find((item) => item.userId === pick.userId);
    if (!colleague) continue;
    const email = colleague.email.toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);
    out.push({ email, role: "member", ...(pick.teamId ? { teamIds: [pick.teamId] } : {}) });
  }
  for (const email of emails) {
    const address = email.toLowerCase();
    if (seen.has(address)) continue;
    seen.add(address);
    out.push({ email: address, role });
  }
  return out;
}

/** "Invite 5 people", or "Continue" when nobody is picked. */
export function inviteLabel(count: number): string {
  if (count === 0) return "Continue";
  return count === 1 ? "Invite 1 person" : `Invite ${count} people`;
}
