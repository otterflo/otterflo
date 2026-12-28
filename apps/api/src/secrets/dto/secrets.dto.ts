import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateNested } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { NAME_MAX, SCOPE_KINDS, SECRET_USES, type ScopeKind, type SecretUse, VALUE_MAX } from '../lib/secret-rules.js';
import { SECRETS_ON_SERVERS, type SecretsOnServers } from '../lib/server-secrets.js';

/** Where a secret works, as a body sets it (contracts/secrets.md, "Scope"). */
export class SecretScopeInputDto {
  @ApiProperty({ enum: SCOPE_KINDS, example: 'repo' })
  @IsIn(SCOPE_KINDS)
  kind: ScopeKind;

  @ApiPropertyOptional({ example: '/Development/Projects/billing', description: 'For `folder`: a workspace path that starts with a team folder.' })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 4096)
  path?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'For `repo`: the repo mount (contracts/github.md, "Repo mounts").' })
  @IsOptional()
  @IsUUID()
  mountId?: string;
}

export class CreateSecretDto {
  @ApiProperty({ example: 'STRIPE_SECRET_KEY', maxLength: NAME_MAX, description: 'The environment variable: capital letters, digits and underscores.' })
  @Trim()
  @IsString()
  @Length(1, NAME_MAX)
  name: string;

  @ApiProperty({
    writeOnly: true,
    minLength: 8,
    maxLength: VALUE_MAX,
    description: 'Stored encrypted and never returned. Line breaks at its end are dropped.',
  })
  @IsString()
  @Length(1, VALUE_MAX + 16)
  value: string;

  @ApiProperty({ type: SecretScopeInputDto })
  @ValidateNested()
  @Type(() => SecretScopeInputDto)
  scope: SecretScopeInputDto;

  @ApiProperty({ enum: SECRET_USES, isArray: true, example: ['tasks_that_change_it', 'fixing_failed_checks'] })
  @IsArray()
  @ArrayMaxSize(SECRET_USES.length)
  @IsIn(SECRET_USES, { each: true })
  uses: SecretUse[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    nullable: true,
    format: 'uuid',
    description: 'With `routines` in `uses`: only these routines. Left out or null: every routine.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  routineIds?: string[] | null;
}

export class UpdateSecretDto {
  @ApiPropertyOptional({ example: 'STRIPE_SECRET_KEY', maxLength: NAME_MAX })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, NAME_MAX)
  name?: string;

  @ApiPropertyOptional({ writeOnly: true, minLength: 8, maxLength: VALUE_MAX, description: 'Replace value. Stored encrypted and never returned.' })
  @IsOptional()
  @IsString()
  @Length(1, VALUE_MAX + 16)
  value?: string;

  @ApiPropertyOptional({ type: SecretScopeInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SecretScopeInputDto)
  scope?: SecretScopeInputDto;

  @ApiPropertyOptional({ enum: SECRET_USES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SECRET_USES.length)
  @IsIn(SECRET_USES, { each: true })
  uses?: SecretUse[];

  @ApiPropertyOptional({ type: String, isArray: true, nullable: true, format: 'uuid', description: 'null: every routine.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  routineIds?: string[] | null;
}

class SecretPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

class SecretRoutineDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Nightly import' })
  name: string;
}

export class SecretScopeDto {
  @ApiProperty({ enum: SCOPE_KINDS })
  kind: ScopeKind;

  @ApiProperty({ type: String, nullable: true, example: '/Development/web', description: 'Null for the whole workspace, and for a repo that was unmounted.' })
  path: string | null;

  @ApiPropertyOptional({ format: 'uuid', description: 'The team folder, for `folder` and `repo`.' })
  teamId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'For `repo`.' })
  mountId?: string;

  @ApiPropertyOptional({ example: 'acme/web', description: 'For `repo`: `owner/name`.' })
  repo?: string;
}

/** A secret, without its value (contracts/secrets.md, "The secret"). */
export class SecretDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ example: 'STRIPE_SECRET_KEY' })
  name: string;

  @ApiProperty({ type: SecretScopeDto })
  scope: SecretScopeDto;

  @ApiProperty({ enum: SECRET_USES, isArray: true })
  uses: SecretUse[];

  @ApiProperty({ type: SecretRoutineDto, isArray: true, nullable: true, description: 'Null: every routine (or `routines` is not in `uses`).' })
  routines: SecretRoutineDto[] | null;

  @ApiProperty({ type: SecretPersonDto, nullable: true })
  createdBy: SecretPersonDto | null;

  @ApiProperty({ type: SecretPersonDto, nullable: true, description: 'Who last saved its value.' })
  updatedBy: SecretPersonDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', description: 'When its value was last saved.' })
  updatedAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastUsedAt: Date | null;
}

export class SecretUsesQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

/** One run that got a secret (contracts/secrets.md, "Audit trail"). */
export class SecretUseDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty({ enum: ['chat', 'task'], nullable: true, description: 'Null when the run is gone.' })
  kind: 'chat' | 'task' | null;

  @ApiProperty({ enum: SECRET_USES })
  use: string;

  @ApiProperty({ type: SecretRoutineDto, nullable: true, description: '`{ id, name }` of the agent.' })
  agent: { id: string; name: string } | null;

  @ApiProperty({ type: SecretPersonDto, nullable: true })
  startedBy: SecretPersonDto | null;

  @ApiProperty({ type: String, nullable: true, description: 'Null for a caller who can’t open the chat.' })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true })
  taskId: string | null;

  @ApiProperty({ type: String, nullable: true })
  routineId: string | null;

  @ApiProperty({ type: String, nullable: true })
  approvalId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  usedAt: Date;
}

/** `POST /internal/runs/:runId/secrets`: the runner asks for the values of the context's refs. */
export class SecretValuesRequestDto {
  @ApiProperty({ type: String, isArray: true })
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @Length(1, 200, { each: true })
  refs: string[];
}

/** `GET` and `PATCH /v1/workspaces/:id/secret-settings` (contracts/run-locations.md, "Secrets on a server"). */
export class SecretSettingsDto {
  @ApiProperty({
    enum: SECRETS_ON_SERVERS,
    description: "`team`: team servers, which owners and admins install (the default); `all`: people's own servers too; `none`.",
  })
  secretsOnServers: SecretsOnServers;
}

export class UpdateSecretSettingsDto {
  @ApiPropertyOptional({ enum: SECRETS_ON_SERVERS })
  @IsOptional()
  @IsIn(SECRETS_ON_SERVERS)
  secretsOnServers?: SecretsOnServers;
}
