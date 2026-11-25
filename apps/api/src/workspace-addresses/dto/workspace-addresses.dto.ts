import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { WorkspaceSummaryDto } from '../../workspaces/dto/workspaces.dto.js';
import { JOIN_INBOX_FILTERS, JOIN_REQUEST_STATUSES, type JoinInboxFilter, type JoinRequestStatus } from '../lib/join-requests.js';

// --- addresses (contracts/product-api.md, "Workspace addresses") ----------------------------

export const ADDRESS_CHECK_REASONS = ['invalid', 'reserved', 'taken'] as const;
export type AddressCheckReason = (typeof ADDRESS_CHECK_REASONS)[number];

/** `GET /v1/workspace-addresses/check`. */
export class CheckAddressQueryDto {
  @ApiProperty({ example: 'fernway-hq', description: 'The slug as typed. One that breaks the rules answers `reason: "invalid"`.' })
  @Trim()
  @IsString()
  @MaxLength(200)
  slug: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: "A workspace the caller is in (404 otherwise): its own slug, now or before, counts as available.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  workspaceId?: string;
}

export class AddressCheckDto {
  @ApiProperty({ example: 'fernway-hq', description: 'The slug checked.' })
  slug: string;

  @ApiProperty()
  available: boolean;

  @ApiProperty({
    enum: ADDRESS_CHECK_REASONS,
    nullable: true,
    description: 'Null when it is available. `invalid`: it breaks the rules. `reserved`: nobody can take it. `taken`: another workspace has or had it.',
  })
  reason: AddressCheckReason | null;
}

// --- asking to join (contracts/product-api.md, "Asking to join") ------------------------------

/** A request to join, as the person asking sees it. */
export class JoinRequestDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: JOIN_REQUEST_STATUSES, description: '`expired` 30 days after it was made, unanswered.' })
  status: JoinRequestStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', description: '30 days after it was made.' })
  expiresAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When it was approved or denied.' })
  answeredAt: Date | null;
}

/** `GET /v1/workspace-addresses/:slug`. */
export class AddressDto {
  @ApiProperty({ example: 'fernway', description: 'The slug asked about.' })
  slug: string;

  @ApiProperty({ example: 'fernway-hq', description: "The workspace's slug now: different when `slug` is an old one." })
  currentSlug: string;

  @ApiProperty({ description: 'Whether the caller is in the workspace.' })
  member: boolean;

  @ApiProperty({
    type: WorkspaceSummaryDto,
    nullable: true,
    description: 'As in GET /v1/me, for a member. Null for anyone else: a non-member never sees the name, logo, members or id.',
  })
  workspace: WorkspaceSummaryDto | null;

  @ApiProperty({ type: JoinRequestDto, nullable: true, description: "A non-member's newest request to join it, or null. Null for members." })
  joinRequest: JoinRequestDto | null;
}

class JoinRequestPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;

  @ApiProperty({ example: 'sam@harbor.example' })
  email: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;

  @ApiProperty({ description: 'Whether the address is proven, so approvers know whom they let in.' })
  emailVerified: boolean;
}

class JoinRequestAnswererDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

/** A request to join, as owners and admins see it. */
export class InboxJoinRequestBodyDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: JOIN_REQUEST_STATUSES })
  status: JoinRequestStatus;

  @ApiProperty({ type: JoinRequestPersonDto, description: 'Who asks.' })
  person: JoinRequestPersonDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  answeredAt: Date | null;

  @ApiProperty({ type: JoinRequestAnswererDto, nullable: true, description: 'Who approved or denied it. Null until then, and once that person is deleted.' })
  answeredBy: JoinRequestAnswererDto | null;
}

export class InboxJoinRequestDto {
  @ApiProperty({ enum: ['join_request'] })
  kind: 'join_request';

  @ApiProperty({ type: InboxJoinRequestBodyDto })
  request: InboxJoinRequestBodyDto;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the caller answered it, which took it out of Needs you. Null while pending.' })
  handledAt: Date | null;
}

export class ListJoinInboxQueryDto {
  @ApiPropertyOptional({
    enum: JOIN_INBOX_FILTERS,
    default: 'all',
    description: '`open`: pending requests (Needs you). `handled`: the ones the caller answered. `all`: both.',
  })
  @IsOptional()
  @IsIn(JOIN_INBOX_FILTERS)
  status?: JoinInboxFilter;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    example: '2026-11-23T00:00:00.000Z',
    description: 'Only items made (handled ones: answered) at or after this time.',
  })
  @IsOptional()
  @IsISO8601()
  since?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
