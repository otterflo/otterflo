import type { WorkspaceRole } from "@/lib/api/types";

/** Owners and admins run the workspace: members, invitations, teams and its name. */
export function canManageWorkspace(role: WorkspaceRole): boolean {
  return role === "owner" || role === "admin";
}

export interface MemberControls {
  /** The roles the viewer may give this person, current one included. Empty: the role is read-only. */
  roles: WorkspaceRole[];
  canRemove: boolean;
}

const NO_CONTROLS: MemberControls = { roles: [], canRemove: false };

/**
 * What the viewer may change on someone's row on Members (contracts/product-api.md): owners
 * change or remove anyone; admins can't touch owners or make anyone an owner; members change
 * nothing. Nobody changes their own row here, so the last owner can't demote or remove themselves.
 */
export function memberControls(
  viewer: { userId: string; role: WorkspaceRole },
  person: { userId: string; role: WorkspaceRole },
): MemberControls {
  if (viewer.userId === person.userId) return NO_CONTROLS;
  if (viewer.role === "owner") return { roles: ["owner", "admin", "member"], canRemove: true };
  if (viewer.role === "admin" && person.role !== "owner") return { roles: ["admin", "member"], canRemove: true };
  return NO_CONTROLS;
}

/** Role names for menus, and for sentences: "Sam is now an admin". */
/**
 * Whether a role change asks first. Making someone an owner does: owners can change anyone's
 * role, the person asking included. Every other change applies at once.
 */
export function roleChangeAsksFirst(from: WorkspaceRole, to: WorkspaceRole): boolean {
  return to === "owner" && from !== "owner";
}

export const ROLE_OPTIONS: Record<WorkspaceRole, { label: string; article: string }> = {
  owner: { label: "Owner", article: "an owner" },
  admin: { label: "Admin", article: "an admin" },
  member: { label: "Member", article: "a member" },
};
