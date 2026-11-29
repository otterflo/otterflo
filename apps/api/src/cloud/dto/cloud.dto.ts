import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

/** POST /v1/server/cloud/link (contracts/cloud-services.md, "Sign-in and return"). */
export class StartLinkDto {
  @ApiPropertyOptional({ type: [String], example: ['plugins', 'models', 'github', 'storage'], description: 'The services to ask for; all four when left out.' })
  @IsOptional()
  @IsArray()
  services?: string[];
}

/** PUT /v1/server/cloud/key ("Pasting a key"). */
export class PasteCloudKeyDto {
  @ApiProperty({ description: 'A key from Linked servers on app.otterflo.com. Checked with Otterflo Cloud first; sealed; never returned.', example: 'ofck_live_…' })
  @IsString()
  @MaxLength(200)
  key: string;
}

/** PATCH /v1/server/cloud: the server's name at the cloud and its services' switches. */
export class UpdateCloudLinkDto {
  @ApiPropertyOptional({ example: 'Acme' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'boolean' }, example: { storage: false }, description: '`plugins`, `models`, `github`, `storage`: on or off.' })
  @IsOptional()
  @IsObject()
  services?: Record<string, boolean>;
}

/** POST /v1/server/storage-key/kept: the version a copy was kept of. */
export class StorageKeyKeptDto {
  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(1)
  version: number;
}

// --- the Inbox at a plan limit (contracts/cloud-services.md, "The Inbox at a plan limit") ---------

export const CLOUD_LIMIT_FILTERS = ['open', 'handled', 'all'] as const;

/** `GET /v1/workspaces/:id/inbox/cloud-limits`. */
export class ListCloudLimitsQueryDto {
  @ApiPropertyOptional({ enum: CLOUD_LIMIT_FILTERS, default: 'all' })
  @IsOptional()
  @IsIn(CLOUD_LIMIT_FILTERS)
  status?: (typeof CLOUD_LIMIT_FILTERS)[number];

  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'Only items made (handled ones: marked done) at or after it.' })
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

export class MarkCloudLimitsDoneDto {
  @ApiPropertyOptional({ type: String, isArray: true, format: 'uuid', maxItems: 200 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  noticeIds?: string[];

  @ApiPropertyOptional({ description: 'Every item still open.' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

export class MarkCloudLimitsDoneResultDto {
  @ApiProperty({ type: String, isArray: true, format: 'uuid' })
  noticeIds: string[];
}

class CloudLimitLinkedByDto {
  @ApiProperty({ example: 'Alex Morgan' }) name: string;
}

/** A `cloud_limit` Inbox item: a plan limit this server reached. */
export class InboxCloudLimitDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ enum: ['cloud_limit'] }) kind: 'cloud_limit';
  @ApiProperty({ enum: ['plugins', 'models', 'github', 'storage'] }) service: 'plugins' | 'models' | 'github' | 'storage';
  @ApiProperty({ example: 'calls', description: 'The cloud’s meter: `calls`, `cost_micros`, `api_calls`, `bytes`…' }) meter: string;
  @ApiProperty({ format: 'date-time', description: 'When the plan’s period ends and the limit resets.' }) resetsAt: string;
  @ApiProperty({ format: 'date-time', description: 'When this server heard the limit was reached.' }) createdAt: string;
  @ApiProperty({ description: 'The caller is a server admin, who can change the plan.' }) canManage: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'The account’s Billing page on app.otterflo.com, for server admins.' }) manageUrl: string | null;
  @ApiProperty({ type: CloudLimitLinkedByDto, nullable: true, description: 'Who linked the server, so others know whom to ask.' }) linkedBy: CloudLimitLinkedByDto | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) doneAt: string | null;
}
