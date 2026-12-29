import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Length, Matches, ValidateIf } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { SLUG_PATTERN, SLUG_REGEX, SLUG_RULES_MESSAGE } from '../lib/slug.js';

export const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const;

const PLAN_DESCRIPTION = "The workspace's billing plan. Always null until billing exists.";
const LOGO_DESCRIPTION = "The workspace's avatar, served to members by GET /v1/workspaces/{id}/avatar (contracts/onboarding.md). Null when it has none.";
const COLOR_DESCRIPTION = "The workspace's brand color (#RRGGBB), set in onboarding. Null when unset.";

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'Acme', minLength: 1, maxLength: 64 })
  @Trim()
  @IsString()
  @Length(1, 64)
  name: string;

  @ApiPropertyOptional({
    example: 'acme',
    pattern: SLUG_PATTERN,
    description:
      "The workspace's address, WEB_URL/w/{slug}. Made from the name when omitted. Reserved slugs answer 400; one another workspace has or had answers 409.",
  })
  @IsOptional()
  @Trim()
  @IsString()
  @Matches(SLUG_REGEX, { message: SLUG_RULES_MESSAGE })
  slug?: string;
}

export class UpdateWorkspaceDto {
  @ApiPropertyOptional({ example: 'Acme Studio', minLength: 1, maxLength: 64 })
  @ValidateIf((_, value) => value !== undefined)
  @Trim()
  @IsString()
  @Length(1, 64)
  name?: string;

  @ApiPropertyOptional({
    example: 'acme-studio',
    pattern: SLUG_PATTERN,
    description:
      'The new address. The old one keeps opening the workspace, and no other workspace can take it; the workspace can take an old slug of its own back. Reserved slugs answer 400; one another workspace has or had answers 409.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @Trim()
  @IsString()
  @Matches(SLUG_REGEX, { message: SLUG_RULES_MESSAGE })
  slug?: string;
}

/** The workspace is suspended (contracts/product-api.md, "Suspended workspaces"): never why, or by whom. */
export class WorkspaceSuspendedDto {
  @ApiProperty({ type: String, format: 'date-time' })
  since: Date;
}

const SUSPENDED_DESCRIPTION = "Set while the server's admins have suspended it: its agents can't start runs, its files are as they were. Null otherwise.";

export class WorkspaceDto {
  @ApiProperty({ format: 'uuid', example: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41' })
  id: string;

  @ApiProperty({ example: 'Acme' })
  name: string;

  @ApiProperty({ example: 'acme' })
  slug: string;

  @ApiProperty({ enum: WORKSPACE_ROLES, description: "The caller's role." })
  role: (typeof WORKSPACE_ROLES)[number];

  @ApiProperty({ type: String, nullable: true, example: null, description: PLAN_DESCRIPTION })
  plan: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'http://api.otterflo.localhost:4300/v1/workspaces/0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41/avatar?v=1795500000000', description: LOGO_DESCRIPTION })
  logo: string | null;

  @ApiProperty({ type: String, nullable: true, example: '#1F7A4D', description: COLOR_DESCRIPTION })
  color: string | null;

  @ApiProperty({ type: WorkspaceSuspendedDto, nullable: true, description: SUSPENDED_DESCRIPTION })
  suspended: WorkspaceSuspendedDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class WorkspaceSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Acme' })
  name: string;

  @ApiProperty({ example: 'acme' })
  slug: string;

  @ApiProperty({ enum: WORKSPACE_ROLES })
  role: (typeof WORKSPACE_ROLES)[number];

  @ApiProperty({ type: String, nullable: true, example: null, description: PLAN_DESCRIPTION })
  plan: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'http://api.otterflo.localhost:4300/v1/workspaces/0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41/avatar?v=1795500000000', description: LOGO_DESCRIPTION })
  logo: string | null;

  @ApiProperty({ type: String, nullable: true, example: '#1F7A4D', description: COLOR_DESCRIPTION })
  color: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the caller last made a request in the workspace, as Member.lastActiveAt (up to 5 minutes behind), or null.',
  })
  lastActiveAt: Date | null;

  @ApiProperty({ type: WorkspaceSuspendedDto, nullable: true, description: SUSPENDED_DESCRIPTION })
  suspended: WorkspaceSuspendedDto | null;
}
