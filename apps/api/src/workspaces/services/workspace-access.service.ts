import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { Member } from '../../members/entities/member.entity.js';
import type { Workspace } from '../entities/workspace.entity.js';

export interface Membership {
  workspace: Workspace;
  role: WorkspaceRole;
}

/** A member's role string ("admin" or "admin,member") as the strongest of owner, admin, member. */
export function primaryRole(role: string | null | undefined): WorkspaceRole {
  const roles = (role ?? '').split(',').map((r) => r.trim());
  if (roles.includes('owner')) return 'owner';
  if (roles.includes('admin')) return 'admin';
  return 'member';
}

/**
 * Who may do what in a workspace. A workspace the caller isn't in answers 404, so its
 * existence isn't revealed; an API key only reaches its own workspace.
 */
@Injectable()
export class WorkspaceAccessService {
  constructor(@InjectRepository(Member) private readonly members: Repository<Member>) {}

  async membership(actor: Actor, workspaceId: string): Promise<Membership> {
    const missing = notFound('Workspace not found.');
    if (!isUuid(workspaceId)) throw missing;
    if (actor.apiKey && actor.apiKey.workspaceId !== workspaceId) throw missing;
    const member = await this.members.findOne({
      where: { workspaceId, userId: actor.userId },
      relations: { workspace: true },
    });
    if (!member?.workspace) throw missing;
    return { workspace: member.workspace, role: primaryRole(member.role) };
  }

  /** The membership of an owner or admin; members get 403. */
  async requireAdmin(actor: Actor, workspaceId: string, action: string): Promise<Membership> {
    const membership = await this.membership(actor, workspaceId);
    if (membership.role === 'member') throw forbidden(`Only owners and admins can ${action}.`);
    return membership;
  }

  /** Whether a person is a member of a workspace. */
  async isMember(workspaceId: string, userId: string): Promise<boolean> {
    if (!isUuid(workspaceId) || !isUuid(userId)) return false;
    return this.members.existsBy({ workspaceId, userId });
  }
}
