import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { WORKSPACE_ROLES } from '../../workspaces/dto/workspaces.dto.js';

export type MemberRole = (typeof WORKSPACE_ROLES)[number];

export class UpdateMemberDto {
  @ApiProperty({
    enum: WORKSPACE_ROLES,
    description: 'Owners give any role. Admins give admin or member, and only to members and admins.',
  })
  @IsIn(WORKSPACE_ROLES)
  role: MemberRole;
}

export class MemberDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;

  @ApiProperty({ example: 'alex@example.com' })
  email: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;

  @ApiProperty({ enum: WORKSPACE_ROLES })
  role: MemberRole;

  @ApiProperty({
    type: String,
    format: 'uuid',
    isArray: true,
    description:
      'Their teams besides General, among the teams the caller can see: every team for owners and admins, ' +
      "the caller's own teams for members.",
  })
  teamIds: string[];

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When they last made a request in this workspace, with the app or an API key (REST or MCP), to within ' +
      '5 minutes. Agent runs do not count. Null until their first request.',
  })
  lastActiveAt: Date | null;
}
