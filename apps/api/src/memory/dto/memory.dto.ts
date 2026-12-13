import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { FACT_KINDS, type FactKind } from '../lib/memory-limits.js';
import { MEMORY_SCOPES, type MemoryScope } from '../lib/memory-scope.js';

const SHARED_SCOPES = ['workspace', 'team', 'project'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'since is a date: YYYY-MM-DD';
/** A fact's words as sent: the service says when they are over 280 characters (`memory_refused`). */
const TEXT_MAX = 2_000;

const bool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

export class MemoryListQueryDto {
  @ApiPropertyOptional({ enum: MEMORY_SCOPES }) @IsOptional() @IsIn(MEMORY_SCOPES) scope?: MemoryScope;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() teamId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ description: 'Fill `past` too.' }) @IsOptional() @Transform(bool) @IsBoolean() past?: boolean;
  @ApiPropertyOptional({ description: "Only facts matching these words (search's query rules)." }) @IsOptional() @IsString() @MaxLength(200) q?: string;
}

export class MemoryRecentQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 30, default: 7 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(30) days?: number;
}

export class MemoryScopeQueryDto {
  @ApiPropertyOptional({ enum: MEMORY_SCOPES }) @IsOptional() @IsIn(MEMORY_SCOPES) scope?: MemoryScope;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() teamId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() projectId?: string;
}

export class AddMemoryDto {
  @ApiProperty({ enum: MEMORY_SCOPES }) @IsIn(MEMORY_SCOPES) scope: MemoryScope;
  @ApiPropertyOptional({ format: 'uuid', description: 'A team folder memory: its team folder.' }) @IsOptional() @IsUUID() teamId?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'A project memory: its project.' }) @IsOptional() @IsUUID() projectId?: string;
  @ApiProperty({ description: 'One plain sentence, 1 to 280 characters.' }) @IsString() @MaxLength(TEXT_MAX) text: string;
  @ApiPropertyOptional({ enum: FACT_KINDS }) @IsOptional() @IsIn(FACT_KINDS) kind?: FactKind;
  @ApiPropertyOptional({ example: '2026-12-08', description: 'When it became true. Default today.' }) @IsOptional() @Matches(DATE, { message: DATE_MESSAGE }) since?: string;
  @ApiPropertyOptional({ description: 'A current memory it replaces: moved to Past, until `since`.' }) @IsOptional() @IsString() @MaxLength(20) replaces?: string;
}

export class PatchMemoryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(TEXT_MAX) text?: string;
  @ApiPropertyOptional({ enum: FACT_KINDS }) @IsOptional() @IsIn(FACT_KINDS) kind?: FactKind;
  @ApiPropertyOptional({ example: '2026-12-08' }) @IsOptional() @Matches(DATE, { message: DATE_MESSAGE }) since?: string;
  @ApiPropertyOptional({ description: 'True: the fact changed, so the old one moves to Past and a new one takes its place.' }) @IsOptional() @IsBoolean() changed?: boolean;
}

export class ShareMemoryDto {
  @ApiPropertyOptional({ enum: SHARED_SCOPES, description: "Default: the memory's shareTo." }) @IsOptional() @IsIn(MEMORY_SCOPES) scope?: MemoryScope;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() teamId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() projectId?: string;
}

export class ForgetAllDto {
  @ApiProperty({ enum: MEMORY_SCOPES }) @IsIn(MEMORY_SCOPES) scope: MemoryScope;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() teamId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() projectId?: string;
  @ApiProperty({ description: 'The current and Past facts the caller saw in the confirmation; another number answers 409.' }) @IsInt() @Min(0) count: number;
}

export class SuggestionsQueryDto {
  @ApiPropertyOptional({ enum: ['pending', 'deciding', 'added', 'dismissed', 'expired'] })
  @IsOptional()
  @IsIn(['pending', 'deciding', 'added', 'dismissed', 'expired'])
  status?: 'pending' | 'deciding' | 'added' | 'dismissed' | 'expired';
}

export class SuggestMemoryDto {
  @ApiProperty({ enum: SHARED_SCOPES }) @IsIn(MEMORY_SCOPES) scope: MemoryScope;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() teamId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() projectId?: string;
  @ApiProperty() @IsString() @MaxLength(TEXT_MAX) text: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) replaces?: string;
  @ApiPropertyOptional({ description: 'One sentence: why.' }) @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class AddSuggestionDto {
  @ApiPropertyOptional({ description: 'The words, edited before they are added.' }) @IsOptional() @IsString() @MaxLength(TEXT_MAX) text?: string;
  @ApiPropertyOptional({ enum: FACT_KINDS }) @IsOptional() @IsIn(FACT_KINDS) kind?: FactKind;
  @ApiPropertyOptional({ example: '2026-12-08' }) @IsOptional() @Matches(DATE, { message: DATE_MESSAGE }) since?: string;
}

export class TeamModeDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() teamId: string;
  @ApiProperty({ enum: ['auto', 'ask'] }) @IsIn(['auto', 'ask']) mode: 'auto' | 'ask';
}

export class MeSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() learnAboutMe?: boolean;
}

export class PatchMemorySettingsDto {
  @ApiPropertyOptional({ description: 'Memory in the workspace (owners and admins).' }) @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ description: 'Learn from chats and tasks (owners and admins).' }) @IsOptional() @IsBoolean() learn?: boolean;
  @ApiPropertyOptional({ enum: ['auto', 'ask'], description: "The workspace's file: Save it or Ask first (owners and admins)." }) @IsOptional() @IsIn(['auto', 'ask']) workspaceMode?: 'auto' | 'ask';
  @ApiPropertyOptional({ type: TeamModeDto, isArray: true, description: "Team folders' modes; their projects follow (owners and admins)." })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => TeamModeDto)
  teams?: TeamModeDto[];
  @ApiPropertyOptional({ type: MeSettingsDto, description: "The caller's own Learn about me." }) @IsOptional() @ValidateNested() @Type(() => MeSettingsDto) me?: MeSettingsDto;
}

export class PutWorkspaceMemoryDto {
  @ApiProperty({ description: 'The whole file, Markdown.' }) @IsString() @MaxLength(70_000) content: string;
  @ApiProperty({ description: 'The version it is based on; a newer one answers 409.' }) @IsInt() @Min(0) baseVersion: number;
}

export class WorkspaceMemoryVersionsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class RestoreWorkspaceMemoryDto {
  @ApiProperty() @IsInt() @Min(1) version: number;
}

export class MemoryNotesQueryDto {
  @ApiPropertyOptional({ description: 'Only notes after this moment.' }) @IsOptional() @IsISO8601() since?: string;
}

export class TaskMemoryNotesQueryDto extends MemoryNotesQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: "The task's workspace: task IDs are unique within a workspace only." }) @IsOptional() @IsUUID() workspaceId?: string;
}

/** A Memory (contracts/memory.md, "Shapes"), for the API's documentation. */
export class MemoryDto {
  @ApiProperty({ example: 'm_7q2x9k4d1w' }) id: string;
  @ApiProperty() text: string;
  @ApiProperty({ enum: FACT_KINDS }) kind: string;
  @ApiProperty({ enum: MEMORY_SCOPES }) scope: string;
  @ApiProperty({ nullable: true }) team: { id: string; name: string } | null;
  @ApiProperty({ nullable: true }) project: { id: string; name: string } | null;
  @ApiProperty({ example: '/Fernway/MEMORY.md' }) path: string;
  @ApiProperty({ enum: ['current', 'past'] }) section: string;
  @ApiProperty({ example: '2026-12-08' }) since: string;
  @ApiProperty({ nullable: true, type: String }) until: string | null;
  @ApiProperty({ nullable: true, description: '`{ type, id, title, url, open: true }`, or `{ type, open: false }` for a reader who can\'t open it; null for a line typed by hand.' })
  source: unknown;
  @ApiProperty({ description: '`[{ userId, name }]`: who added, approved, shared or edited it.' }) confirmedBy: unknown[];
  @ApiProperty({ nullable: true }) addedBy: unknown;
  @ApiProperty({ nullable: true, type: String }) savedAt: string | null;
  @ApiProperty({ nullable: true, type: String }) replaces: string | null;
  @ApiPropertyOptional({ nullable: true, type: Object, description: 'Its person only: `{ scope, team, project }`, where Share sends it.' }) shareTo?: { scope: string; team: { id: string; name: string } | null; project: { id: string; name: string } | null } | null;
  @ApiPropertyOptional({ description: 'Its person only.' }) hidden?: boolean;
  @ApiProperty({ description: 'The line looks like a password or key: agents never see it.' }) secret: boolean;
  @ApiProperty() url: string;
  @ApiProperty() canEdit: boolean;
  @ApiProperty() canUndo: boolean;
}
