import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import { In, MoreThan, type Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { callAuthAsCaller } from '../../auth/lib/auth-call.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import type { User } from '../../users/entities/user.entity.js';
import { conflict, forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { Team } from '../../teams/entities/team.entity.js';
import { Invitation } from '../../workspaces/entities/invitation.entity.js';
import { MailCapsService } from '../../mail/services/mail-caps.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { CreateInvitationDto, InvitationDto } from '../dto/invitations.dto.js';

/** Better Auth keeps an invitation's teams comma-separated in `teamId`. */
export function invitationTeamIds(teamId: string | null): string[] {
  return (teamId ?? '').split(',').map((id) => id.trim()).filter(Boolean);
}

const toDto = (invitation: Invitation, inviter: Pick<User, 'id' | 'name' | 'email'> | null): InvitationDto => ({
  id: invitation.id,
  email: invitation.email,
  role: invitation.role ?? 'member',
  teamIds: invitationTeamIds(invitation.teamId),
  status: invitation.status,
  expiresAt: invitation.expiresAt,
  createdAt: invitation.createdAt,
  invitedBy: {
    userId: invitation.inviterId,
    name: inviter ? inviter.name || inviter.email : 'Former member',
  },
});

/**
 * Invitations to a workspace (Better Auth organization invitations). Better Auth sends the
 * email (link: WEB_URL/invite/:id, valid 7 days) and, when the invitee accepts with
 * `organization.acceptInvitation`, adds them to the workspace and to `teamIds`. Everyone
 * belongs to General, so it is never listed in `teamIds`.
 */
@Injectable()
export class InvitationsService {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectRepository(Invitation) private readonly invitations: Repository<Invitation>,
    @InjectRepository(Team) private readonly teams: Repository<Team>,
    private readonly access: WorkspaceAccessService,
    private readonly mailCaps: MailCapsService,
  ) {}

  /** Pending, unexpired invitations, newest first. */
  async list(actor: Actor, workspaceId: string): Promise<InvitationDto[]> {
    await this.access.requireAdmin(actor, workspaceId, 'see invitations');
    const invitations = await this.invitations.find({
      where: { workspaceId, status: 'pending', expiresAt: MoreThan(new Date()) },
      relations: { inviter: true },
      order: { createdAt: 'DESC' },
    });
    return invitations.map((invitation) => toDto(invitation, invitation.inviter ?? null));
  }

  async create(
    req: Request,
    res: Response,
    actor: Actor,
    workspaceId: string,
    input: CreateInvitationDto,
  ): Promise<InvitationDto> {
    await this.access.requireAdmin(actor, workspaceId, 'invite people');
    if (actor.apiKey) throw forbidden('Invitations are sent by a signed-in person, not an API key.');

    const requested = [...new Set(input.teamIds ?? [])];
    const teams = requested.length ? await this.teams.findBy({ workspaceId, id: In(requested) }) : [];
    const missing = requested.filter((id) => !teams.some((team) => team.id === id));
    if (missing.length) throw notFound(`No team ${missing[0]} in this workspace.`);
    // In the order the inviter gave them (the database answers `IN` in no particular order).
    const teamIds = requested.filter((id) => teams.some((team) => team.id === id && !team.isGeneral));
    // Email caps (contracts/product-api.md, "Email caps"): invitations one workspace sends a day.
    await this.mailCaps.takeInvitation(workspaceId);

    const created = await callAuthAsCaller(req, res, (headers) =>
      this.auth.api.createInvitation({
        headers,
        body: {
          email: input.email,
          role: input.role,
          organizationId: workspaceId,
          ...(teamIds.length ? { teamId: teamIds } : {}),
        },
        returnHeaders: true,
      }),
    );
    const invitation = await this.invitations.findOneByOrFail({ id: created.id });
    // An invitation lifts a removal's domain join block for that address (contracts/onboarding.md).
    await this.invitations.query(
      `DELETE FROM "workspace_join_blocks" b USING "users" u
       WHERE b."workspace_id" = $1 AND b."user_id" = u."id" AND lower(u."email") = lower($2)`,
      [workspaceId, input.email],
    );
    return toDto(invitation, { id: actor.userId, name: displayName(actor), email: actor.email });
  }

  /**
   * Cancels an invitation; its link stops working. Only a pending one changes, even when the
   * invitee answers at the same moment: one they already accepted or declined answers 409.
   */
  async cancel(actor: Actor, workspaceId: string, invitationId: string): Promise<void> {
    const { workspace } = await this.access.requireAdmin(actor, workspaceId, 'cancel invitations');
    if (!isUuid(invitationId)) throw notFound('Invitation not found.');
    const canceled = await this.invitations
      .createQueryBuilder()
      .update()
      .set({ status: 'canceled' })
      .where(`"id" = :id AND "workspace_id" = :workspaceId AND "status" = 'pending'`, { id: invitationId, workspaceId: workspace.id })
      .execute();
    if (canceled.affected) return;
    const invitation = await this.invitations.findOneBy({ id: invitationId, workspaceId: workspace.id });
    if (!invitation) throw notFound('Invitation not found.');
    if (invitation.status === 'accepted') throw conflict('This invitation was already accepted.');
    if (invitation.status === 'rejected') throw conflict('This invitation was already declined.');
  }
}
