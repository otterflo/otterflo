import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Length, Matches } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { SLUG_PATTERN, SLUG_REGEX } from '../lib/slug.js';

export const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const;

const PLAN_DESCRIPTION = "The workspace's billing plan. Always null until billing exists.";
const LOGO_DESCRIPTION = "The workspace's avatar, served to members by GET /v1/workspaces/{id}/avatar (contracts/onboarding.md). Null when it has none.";
const COLOR_DESCRIPTION = "The workspace's brand colour (#RRGGBB), set in onboarding. Null when unset.";

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'Northwind', minLength: 1, maxLength: 64 })
  @Trim()
  @IsString()
  @Length(1, 64)
  name: string;

  @ApiPropertyOptional({
    example: 'northwind',
    pattern: SLUG_PATTERN,
    description: 'Made from the name when omitted.',
  })
  @IsOptional()
  @Trim()
  @IsString()
  @Matches(SLUG_REGEX, {
    message: 'slug must be 1–48 lowercase letters, digits and dashes, starting and ending with a letter or digit',
  })
  slug?: string;
}

export class UpdateWorkspaceDto {
  @ApiPropertyOptional({ example: 'Northwind Studio', minLength: 1, maxLength: 64 })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 64)
  name?: string;

  @ApiPropertyOptional({ example: 'northwind-studio', pattern: SLUG_PATTERN })
  @IsOptional()
  @Trim()
  @IsString()
  @Matches(SLUG_REGEX, {
    message: 'slug must be 1–48 lowercase letters, digits and dashes, starting and ending with a letter or digit',
  })
  slug?: string;
}

export class WorkspaceDto {
  @ApiProperty({ format: 'uuid', example: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41' })
  id: string;

  @ApiProperty({ example: 'Northwind' })
  name: string;

  @ApiProperty({ example: 'northwind' })
  slug: string;

  @ApiProperty({ enum: WORKSPACE_ROLES, description: "The caller's role." })
  role: (typeof WORKSPACE_ROLES)[number];

  @ApiProperty({ type: String, nullable: true, example: null, description: PLAN_DESCRIPTION })
  plan: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'http://api.otterflo.localhost:4300/v1/workspaces/0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41/avatar?v=1795500000000', description: LOGO_DESCRIPTION })
  logo: string | null;

  @ApiProperty({ type: String, nullable: true, example: '#1F7A4D', description: COLOR_DESCRIPTION })
  color: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class WorkspaceSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Northwind' })
  name: string;

  @ApiProperty({ example: 'northwind' })
  slug: string;

  @ApiProperty({ enum: WORKSPACE_ROLES })
  role: (typeof WORKSPACE_ROLES)[number];

  @ApiProperty({ type: String, nullable: true, example: null, description: PLAN_DESCRIPTION })
  plan: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'http://api.otterflo.localhost:4300/v1/workspaces/0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41/avatar?v=1795500000000', description: LOGO_DESCRIPTION })
  logo: string | null;

  @ApiProperty({ type: String, nullable: true, example: '#1F7A4D', description: COLOR_DESCRIPTION })
  color: string | null;
}
