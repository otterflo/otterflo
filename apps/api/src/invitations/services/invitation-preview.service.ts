import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { TeamColor } from '../../teams/lib/team-colors.js';
import type { InvitationPreviewDto } from '../dto/invitation-preview.dto.js';
import { maskEmail, previewName, previewStatus } from '../lib/preview.js';
import { invitationTeamIds } from './invitations.service.js';

/** People and agents the preview shows by name and picture, at most. */
const SAMPLE = 4;

interface InvitationRow {
  id: string;
  email: string;
  role: string | null;
  status: string;
  expires_at: Date;
  team_id: string | null;
  workspace_id: string;
  workspace_name: string;
  workspace_slug: string;
  inviter_name: string | null;
  inviter_email: string | null;
  inviter_image: string | null;
}

const NOT_FOUND = 'Invitation not found.';

/**
 * The page behind an emailed invite link, before and after signing in. Anyone with the link
 * learns the workspace, who invited them, the role and whether it can still be used, with the
 * address masked. The person it is for, signed in, also sees the teams they join, the people and
 * the agents. Accepting and declining stay with Better Auth (`organization.acceptInvitation`).
 */
@Injectable()
export class InvitationPreviewService {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly availability: AgentAvailabilityService,
    private readonly agentSettings: AgentSettingsService,
  ) {}

  async preview(req: Request, invitationId: string): Promise<InvitationPreviewDto> {
    if (!isUuid(invitationId)) throw notFound(NOT_FOUND);
    const rows: InvitationRow[] = await this.dataSource.query(
      `SELECT i."id", i."email", i."role", i."status", i."expires_at", i."team_id", i."workspace_id",
              w."name" AS "workspace_name", w."slug" AS "workspace_slug",
              u."name" AS "inviter_name", u."email" AS "inviter_email", u."image" AS "inviter_image"
       FROM "workspace_invitations" i
       JOIN "workspaces" w ON w."id" = i."workspace_id"
       LEFT JOIN "users" u ON u."id" = i."inviter_id"
       WHERE i."id" = $1`,
      [invitationId],
    );
    const row = rows[0];
    if (!row) throw notFound(NOT_FOUND);

    const status = previewStatus(row.status, new Date(row.expires_at));
    const viewer = await this.viewer(req);
    const forYou = !!viewer && viewer.email.trim().toLowerCase() === row.email.trim().toLowerCase();
    const alreadyMember = !!viewer && (await this.isMember(row.workspace_id, viewer.id));
    const preview: InvitationPreviewDto = {
      id: row.id,
      status,
      expiresAt: new Date(row.expires_at),
      role: row.role ?? 'member',
      workspace: { id: row.workspace_id, name: row.workspace_name, slug: row.workspace_slug },
      invitedBy: {
        name: row.inviter_email ? previewName(row.inviter_name, row.inviter_email) : 'Former member',
        image: row.inviter_image ?? null,
      },
      emailHint: maskEmail(row.email),
      forYou,
      alreadyMember,
    };
    if (!forYou || status !== 'pending') return preview;

    const [teams, people, agents] = await Promise.all([
      this.teams(row.workspace_id, invitationTeamIds(row.team_id)),
      this.people(row.workspace_id),
      this.agents(row.workspace_id),
    ]);
    return { ...preview, teams, people, agents };
  }

  /** The signed-in person (a session cookie), or null. API keys and run tokens don't count. */
  private async viewer(req: Request): Promise<{ id: string; email: string } | null> {
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    return session ? { id: session.user.id, email: session.user.email } : null;
  }

  private async isMember(workspaceId: string, userId: string): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(`SELECT 1 FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [
      workspaceId,
      userId,
    ]);
    return rows.length > 0;
  }

  /** The teams they join on accepting: General, then the invitation's teams that are still there, by name. */
  private async teams(workspaceId: string, teamIds: string[]): Promise<NonNullable<InvitationPreviewDto['teams']>> {
    const rows: Array<{ id: string; name: string; color: TeamColor; icon: string; is_general: boolean }> = await this.dataSource.query(
      `SELECT "id", "name", "color", "icon", "is_general" FROM "teams"
       WHERE "workspace_id" = $1 AND ("is_general" OR "id" = ANY($2::uuid[]))
       ORDER BY "is_general" DESC, lower("name"), "created_at", "id"`,
      [workspaceId, teamIds.filter((id) => isUuid(id))],
    );
    return rows.map((team) => ({ id: team.id, name: team.name, color: team.color, icon: team.icon, isGeneral: team.is_general }));
  }

  /** How many people are in the workspace, and the first few by how long they have been. */
  private async people(workspaceId: string): Promise<NonNullable<InvitationPreviewDto['people']>> {
    const rows: Array<{ total: string; name: string | null; email: string; image: string | null }> = await this.dataSource.query(
      `SELECT count(*) OVER () AS "total", u."name", u."email", u."image"
       FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id"
       WHERE m."workspace_id" = $1
       ORDER BY m."created_at", m."id"
       LIMIT $2`,
      [workspaceId, SAMPLE],
    );
    return {
      count: Number(rows[0]?.total ?? 0),
      sample: rows.map((person) => ({ name: previewName(person.name, person.email), image: person.image })),
    };
  }

  /**
   * The agents that work on the workspace's tasks: the built-in agent and the coding agents this
   * server can start, leaving out the ones the workspace turned off. Assistants over MCP, which
   * are only assigned tasks, aren't counted.
   */
  private async agents(workspaceId: string): Promise<NonNullable<InvitationPreviewDto['agents']>> {
    const [agents, disabled] = await Promise.all([this.availability.list(), this.agentSettings.disabledAgents(workspaceId)]);
    const working = agents.filter((agent) => agent.kind !== 'mcp' && agent.available && (agent.builtIn || !disabled.includes(agent.id)));
    return {
      count: working.length,
      sample: working.slice(0, SAMPLE).map((agent) => ({ id: agent.id, name: agent.name, logo: agent.logo, kind: agent.kind, builtIn: agent.builtIn })),
    };
  }
}
