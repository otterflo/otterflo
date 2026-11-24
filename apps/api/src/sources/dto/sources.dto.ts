import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import {
  DB_ROLE_PATTERN,
  ENFORCEMENTS,
  type Enforcement,
  LEVELS,
  type Level,
  MASKS,
  type Mask,
  SOURCE_KINDS,
  SOURCE_STATUSES,
  type SourceKind,
  type SourceStatus,
  SSL_MODES,
  type SslMode,
} from '../lib/source-types.js';

/** Host names and addresses: no spaces, slashes or URL parts. */
const HOST_PATTERN = /^[A-Za-z0-9._:[\]%-]{1,253}$/;
/** Database, schema and role names Postgres takes, quoted or not. */
const NAME_PATTERN = /^[^\u0000"\r\n]{1,63}$/;

export class ConnectionInputDto {
  @ApiProperty({ example: 'db.internal.example' })
  @Trim()
  @Matches(HOST_PATTERN, { message: 'host must be a host name or an address' })
  host: string;

  @ApiPropertyOptional({ example: 5432, default: 5432 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @ApiProperty({ example: 'larkspur' })
  @Trim()
  @Matches(NAME_PATTERN, { message: 'database must be a database name' })
  database: string;

  @ApiProperty({ example: 'otterflo_reader' })
  @Trim()
  @Matches(NAME_PATTERN, { message: 'user must be a role name' })
  user: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    writeOnly: true,
    description: 'Stored encrypted and never returned. On PATCH, leave it out to keep the saved one; null removes it.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @Length(1, 500)
  password?: string | null;

  @ApiPropertyOptional({ enum: SSL_MODES, default: 'prefer' })
  @IsOptional()
  @IsIn(SSL_MODES)
  sslMode?: SslMode;
}

export class CreateSourceDto {
  @ApiProperty({ example: 'Production replica', maxLength: 80 })
  @Trim()
  @IsString()
  @Length(1, 80)
  name: string;

  @ApiProperty({ enum: SOURCE_KINDS, example: 'postgres' })
  @IsIn(SOURCE_KINDS)
  kind: SourceKind;

  @ApiProperty({ format: 'uuid', description: 'The team folder it is mounted in.' })
  @IsUUID()
  teamId: string;

  @ApiPropertyOptional({ type: ConnectionInputDto, description: 'Required unless runnerId is given; never with it.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConnectionInputDto)
  connection?: ConnectionInputDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description: "A remote runner that serves it (contracts/remote-runners.md): its connection lives only in that runner's sources file, never here.",
  })
  @IsOptional()
  @IsUUID()
  runnerId?: string;

  @ApiPropertyOptional({ type: String, isArray: true, example: ['public'], description: 'In search order. Default ["public"].' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @Matches(NAME_PATTERN, { each: true, message: 'each schema must be a schema name' })
  schemas?: string[];
}

export class UpdateConnectionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @Matches(HOST_PATTERN, { message: 'host must be a host name or an address' })
  host?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @Matches(NAME_PATTERN, { message: 'database must be a database name' })
  database?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @Matches(NAME_PATTERN, { message: 'user must be a role name' })
  user?: string;

  @ApiPropertyOptional({ type: String, nullable: true, writeOnly: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @Length(1, 500)
  password?: string | null;

  @ApiPropertyOptional({ enum: SSL_MODES })
  @IsOptional()
  @IsIn(SSL_MODES)
  sslMode?: SslMode;
}

export class UpdateSourceDto {
  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 80)
  name?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional({ type: UpdateConnectionDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateConnectionDto)
  connection?: UpdateConnectionDto;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'A remote runner that serves it from now on (its connection here is dropped), or null with a whole connection to go back to one.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  runnerId?: string | null;

  @ApiPropertyOptional({ type: String, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @Matches(NAME_PATTERN, { each: true, message: 'each schema must be a schema name' })
  schemas?: string[];

  @ApiPropertyOptional({ enum: ENFORCEMENTS })
  @IsOptional()
  @IsIn(ENFORCEMENTS)
  enforcement?: Enforcement;

  @ApiPropertyOptional({ example: 'otterflo_default' })
  @IsOptional()
  @Matches(DB_ROLE_PATTERN, { message: 'defaultDbRole must start with otterflo_ and use lower-case letters, digits and _' })
  defaultDbRole?: string;
}

export class AudienceInputDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Leave out for a new audience.' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Support', maxLength: 60 })
  @Trim()
  @IsString()
  @Length(1, 60)
  name: string;

  @ApiProperty({ type: String, isArray: true, format: 'uuid' })
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  teamIds: string[];

  @ApiPropertyOptional({ type: String, nullable: true, example: 'otterflo_support' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(DB_ROLE_PATTERN, { message: 'dbRole must start with otterflo_ and use lower-case letters, digits and _' })
  dbRole?: string | null;
}

export class PutAudiencesDto {
  @ApiProperty({ type: AudienceInputDto, isArray: true, description: 'Most permissive first.' })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AudienceInputDto)
  audiences: AudienceInputDto[];
}

export class ColumnRuleInputDto {
  @ApiProperty({ example: 'public' })
  @IsString()
  @Length(1, 63)
  schema: string;

  @ApiProperty({ example: 'contacts' })
  @IsString()
  @Length(1, 63)
  table: string;

  @ApiProperty({ example: 'email' })
  @IsString()
  @Length(1, 63)
  column: string;

  @ApiPropertyOptional({ enum: ['visible', 'hidden'], description: "The default audience's level: visible or hidden." })
  @IsOptional()
  @IsIn(LEVELS)
  default?: Level;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string', enum: [...LEVELS] }, description: 'Levels by audience id.' })
  @IsOptional()
  @IsObject()
  audiences?: Record<string, Level>;

  @ApiPropertyOptional({ enum: MASKS })
  @IsOptional()
  @IsIn(MASKS)
  mask?: Mask;
}

export class PatchRulesDto {
  @ApiProperty({ type: ColumnRuleInputDto, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => ColumnRuleInputDto)
  columns: ColumnRuleInputDto[];
}

export class QuerySourceDto {
  @ApiProperty({ example: 'SELECT id, name, plan FROM accounts ORDER BY id LIMIT 10' })
  @IsString()
  @Length(1, 20_000)
  sql: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 1000, default: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  maxRows?: number;
}

// --- responses ---------------------------------------------------------------------------------

export class SourceFolderDto {
  @ApiProperty({ format: 'uuid' })
  teamId: string;
  @ApiProperty({ example: 'Customer data' })
  name: string;
  @ApiProperty({ format: 'uuid' })
  rootId: string;
}

export class SourceAudienceRefDto {
  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Null for the default audience.' })
  id: string | null;
  @ApiProperty({ example: 'Support' })
  name: string;
}

export class SourceConnectionDto {
  @ApiProperty() host: string;
  @ApiProperty() port: number;
  @ApiProperty() database: string;
  @ApiProperty() user: string;
  @ApiProperty({ enum: SSL_MODES }) sslMode: SslMode;
  @ApiProperty() hasPassword: boolean;
}

export class SourceRunnerRefDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: ['online', 'offline'] }) status: 'online' | 'offline';
}

export class SourceDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) workspaceId: string;
  @ApiProperty({ enum: SOURCE_KINDS }) kind: SourceKind;
  @ApiProperty() name: string;
  @ApiProperty({ format: 'uuid' }) teamId: string;
  @ApiProperty({ type: SourceFolderDto }) folder: SourceFolderDto;
  @ApiPropertyOptional({ type: SourceConnectionDto, nullable: true, description: 'Owners and admins only. Null when a remote runner serves it.' })
  connection?: SourceConnectionDto | null;
  @ApiProperty({ type: SourceRunnerRefDto, nullable: true, description: 'The remote runner that serves it, or null.' }) runner: SourceRunnerRefDto | null;
  @ApiProperty({ type: String, isArray: true }) schemas: string[];
  @ApiProperty({ enum: ENFORCEMENTS }) enforcement: Enforcement;
  @ApiProperty({ enum: SOURCE_STATUSES }) status: SourceStatus;
  @ApiProperty({ type: String, nullable: true }) statusMessage: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) checkedAt: Date | null;
  @ApiProperty() tables: number;
  @ApiProperty({ type: SourceAudienceRefDto }) audience: SourceAudienceRefDto;
  @ApiProperty({ type: Object, nullable: true, description: '{ userId, name }' }) createdBy: { userId: string; name: string } | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
}

export class AudienceDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ type: String, isArray: true }) teamIds: string[];
  @ApiProperty({ type: String, nullable: true }) dbRole: string | null;
}

export class SourceCheckDto {
  @ApiProperty({ enum: SOURCE_STATUSES }) status: SourceStatus;
  @ApiProperty({ type: String, nullable: true }) message: string | null;
  @ApiProperty({ type: String, isArray: true }) problems: string[];
  @ApiProperty({ type: String, isArray: true }) warnings: string[];
  @ApiProperty({ type: String, nullable: true }) serverVersion: string | null;
  @ApiProperty() tables: number;
}

export class SourceTestDto {
  @ApiProperty({ type: SourceDto }) source: SourceDto;
  @ApiProperty({ type: SourceCheckDto }) check: SourceCheckDto;
}

export class QueryColumnDto {
  @ApiProperty({ type: String, nullable: true }) name: string | null;
  @ApiProperty({ type: String, nullable: true }) type: string | null;
  @ApiProperty() masked: boolean;
}

export class QueryResultDto {
  @ApiProperty({ type: QueryColumnDto, isArray: true }) columns: QueryColumnDto[];
  @ApiProperty({ type: 'array', items: { type: 'array', items: {} } }) rows: unknown[][];
  @ApiProperty() rowCount: number;
  @ApiProperty() truncated: boolean;
  @ApiProperty({ type: SourceAudienceRefDto }) audience: SourceAudienceRefDto;
  @ApiProperty() elapsedMs: number;
}
