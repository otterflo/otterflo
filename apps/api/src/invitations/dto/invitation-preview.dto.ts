import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AGENT_KINDS, type AgentKind } from '@otterflo/agent-registry';
import { TEAM_COLORS, type TeamColor } from '../../teams/lib/team-colors.js';
import { TEAM_ICONS } from '../../teams/lib/team-icons.js';
import { INVITE_STATUSES, type InviteStatus } from '../lib/preview.js';
import { INVITATION_ROLES } from './invitations.dto.js';

class InvitePreviewWorkspaceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Northwind' })
  name: string;

  @ApiProperty({ example: 'northwind' })
  slug: string;
}

class InvitePreviewPersonDto {
  @ApiProperty({ example: 'Alex Morgan', description: "Their name, or their masked address when they have none." })
  name: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;
}

class InvitePreviewTeamDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'General' })
  name: string;

  @ApiProperty({ enum: TEAM_COLORS })
  color: TeamColor;

  @ApiProperty({ example: 'home', description: "The team's icon slug, as in the teams list.", enum: TEAM_ICONS })
  icon: string;

  @ApiProperty({ description: 'True for General, which comes first.' })
  isGeneral: boolean;
}

class InvitePreviewPeopleDto {
  @ApiProperty({ example: 6, description: "The workspace's members." })
  count: number;

  @ApiProperty({ type: InvitePreviewPersonDto, isArray: true, description: 'At most 4, longest-standing members first.' })
  sample: InvitePreviewPersonDto[];
}

class InvitePreviewAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;

  @ApiProperty({ type: String, nullable: true, example: 'claude-code', description: "The registry's logo slug; null for the built-in agent." })
  logo: string | null;

  @ApiProperty({ enum: AGENT_KINDS })
  kind: AgentKind;

  @ApiProperty()
  builtIn: boolean;
}

class InvitePreviewAgentsDto {
  @ApiProperty({ example: 3 })
  count: number;

  @ApiProperty({ type: InvitePreviewAgentDto, isArray: true, description: 'At most 4, the built-in agent first.' })
  sample: InvitePreviewAgentDto[];
}

/** GET /v1/invitations/:id: an invitation as anyone holding its link may see it. */
export class InvitationPreviewDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: INVITE_STATUSES, description: '`expired`: still pending in the database, but past `expiresAt`.' })
  status: InviteStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: Date;

  @ApiProperty({ enum: INVITATION_ROLES })
  role: string;

  @ApiProperty({ type: InvitePreviewWorkspaceDto })
  workspace: InvitePreviewWorkspaceDto;

  @ApiProperty({ type: InvitePreviewPersonDto, description: 'Who sent it, whatever its status.' })
  invitedBy: InvitePreviewPersonDto;

  @ApiProperty({ example: 's•••@northwind.example', description: 'The invited address, always masked.' })
  emailHint: string;

  @ApiProperty({ description: 'The signed-in person is the one invited (by email). False when signed out.' })
  forYou: boolean;

  @ApiProperty({ description: 'The signed-in person is already in the workspace. False when signed out.' })
  alreadyMember: boolean;

  @ApiPropertyOptional({
    type: InvitePreviewTeamDto,
    isArray: true,
    description: 'Only when `forYou` and pending: the teams they join, General first, then by name.',
  })
  teams?: InvitePreviewTeamDto[];

  @ApiPropertyOptional({ type: InvitePreviewPeopleDto, description: 'Only when `forYou` and pending.' })
  people?: InvitePreviewPeopleDto;

  @ApiPropertyOptional({
    type: InvitePreviewAgentsDto,
    description:
      "Only when `forYou` and pending: the agents that work on the workspace's tasks, the built-in agent and the coding agents this server can start, leaving out those the workspace turned off.",
  })
  agents?: InvitePreviewAgentsDto;
}
