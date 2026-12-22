import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { SKILL_MODES, SKILL_SCOPES, type SkillMode, type SkillScope } from '../lib/skill-types.js';

const STATES = ['on', 'off', 'held'] as const;

export class SkillsQueryDto {
  @ApiPropertyOptional({ enum: SKILL_SCOPES })
  @IsOptional()
  @IsIn(SKILL_SCOPES)
  scope?: SkillScope;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({ description: 'Words in the title, name or description.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ enum: STATES })
  @IsOptional()
  @IsIn(STATES)
  state?: (typeof STATES)[number];
}

export class SkillFileInputDto {
  @ApiProperty({ example: 'template.md', description: "Its path in the skill's folder: at most 3 folders deep." })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  path: string;

  @ApiProperty({ description: 'Its text: at most 256 KiB.' })
  @IsString()
  @MaxLength(256 * 1024)
  content: string;
}

export class SkillTargetDto {
  @ApiProperty({ enum: SKILL_SCOPES })
  @IsIn(SKILL_SCOPES)
  scope: SkillScope;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;
}

export class CreateSkillDto extends SkillTargetDto {
  @ApiProperty({ example: 'Launch email' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title: string;

  @ApiPropertyOptional({ example: 'Use this when writing a launch email for Fernway…', description: 'Blank for a skill made untitled (New skill): it is never listed until it has one.' })
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  description?: string;

  @ApiProperty({ description: "The instructions: SKILL.md's body, in Markdown." })
  @IsString()
  @MaxLength(60 * 1024)
  instructions: string;

  @ApiPropertyOptional({ type: [SkillFileInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SkillFileInputDto)
  files?: SkillFileInputDto[];
}

export class PatchSkillDto {
  @ApiPropertyOptional({ description: "Renames the folder (or the `title` key, when the skill has one); never the name agents call it by." })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60 * 1024)
  instructions?: string;

  @ApiProperty({ description: "SKILL.md's version the change is based on." })
  @IsInt()
  @Min(0)
  baseVersion: number;
}

export class SkillReasonDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RestoreSkillDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  version: number;
}

export class UsesQueryDto {
  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Uses before this time.' })
  @IsOptional()
  @IsString()
  before?: string;
}

export class RecentQueryDto {
  @ApiPropertyOptional({ default: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  days?: number;
}

export class GithubImportFromDto {
  @ApiProperty({ example: 'acme-example/skills', description: 'owner/repo, or its github.com address.' })
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  repo: string;

  @ApiPropertyOptional({ example: 'skills', description: 'Only the skills under this folder.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  path?: string;

  @ApiPropertyOptional({ example: 'main', description: 'A branch, a tag or a commit. Default: the default branch.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  ref?: string;
}

export class ImportFromDto {
  @ApiProperty({ type: GithubImportFromDto })
  @ValidateNested()
  @Type(() => GithubImportFromDto)
  github: GithubImportFromDto;
}

export class ImportSkillsDto extends SkillTargetDto {
  @ApiProperty({ type: ImportFromDto })
  @ValidateNested()
  @Type(() => ImportFromDto)
  from: ImportFromDto;
}

export class UpdateSkillVersionDto {
  @ApiProperty({ description: 'The commit Check for updates offered.' })
  @IsString()
  @Matches(/^[0-9a-f]{7,64}$/i)
  version: string;
}

export class TeamModeDto {
  @ApiProperty()
  @IsUUID()
  teamId: string;

  @ApiProperty({ enum: SKILL_MODES })
  @IsIn(SKILL_MODES)
  mode: SkillMode;
}

export class SkillImportsSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  github?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  upload?: boolean;
}

export class PatchSkillSettingsDto {
  @ApiPropertyOptional({ description: 'Agents can make and improve skills.' })
  @IsOptional()
  @IsBoolean()
  agentsSave?: boolean;

  @ApiPropertyOptional({ description: 'Agents may offer to save a chat as a skill.' })
  @IsOptional()
  @IsBoolean()
  offerToSave?: boolean;

  @ApiPropertyOptional({ type: SkillImportsSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SkillImportsSettingsDto)
  imports?: SkillImportsSettingsDto;

  @ApiPropertyOptional({ enum: SKILL_MODES })
  @IsOptional()
  @IsIn(SKILL_MODES)
  workspaceMode?: SkillMode;

  @ApiPropertyOptional({ type: [TeamModeDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => TeamModeDto)
  teams?: TeamModeDto[];
}

export class PutWorkspaceSkillFileDto {
  @ApiProperty()
  @IsString()
  @MaxLength(256 * 1024)
  content: string;

  @ApiPropertyOptional({ description: "SKILL.md's version the change is based on." })
  @IsOptional()
  @IsInt()
  @Min(0)
  baseVersion?: number;
}

/** A skill as the routes answer it (contracts/skills.md, "REST", "Skill"). */
export class SkillDto {
  @ApiProperty() id: string;
  @ApiProperty() title: string;
  @ApiProperty() name: string;
  @ApiProperty({ nullable: true, type: String }) description: string | null;
  @ApiProperty({ enum: SKILL_SCOPES }) scope: SkillScope;
  @ApiProperty({ nullable: true, type: Object }) team: { id: string; name: string } | null;
  @ApiProperty({ nullable: true, type: Object }) project: { id: string; name: string } | null;
  @ApiProperty() path: string;
  @ApiProperty({ enum: STATES }) state: 'on' | 'off' | 'held';
  @ApiProperty() listed: boolean;
  @ApiProperty({ type: [Object] }) files: Array<{ path: string; size: number; nodeId?: string | null }>;
  @ApiProperty({ type: [String] }) droppedKeys: string[];
  @ApiProperty({ type: Object }) source: Record<string, unknown>;
  @ApiProperty({ type: Object }) scan: { status: 'passed' | 'warned' | 'held'; findings: unknown[]; at: string };
  @ApiProperty() usedTimes: number;
  @ApiProperty({ description: 'Uses in the last 7 days.' }) weekUses: number;
  @ApiProperty({ nullable: true, type: String }) lastUsedAt: string | null;
  @ApiProperty({
    nullable: true,
    type: Object,
    description: 'Set when it was added from the verified skills (contracts/skills-catalog.md): `verified` while its SKILL.md is unchanged since the copy.',
  })
  catalog: { id: string; title: string; category: string; version: string; verified: boolean } | null;
  @ApiProperty() version: number;
  @ApiProperty() updatedAt: string;
  @ApiProperty({ nullable: true, type: Object }) updatedBy: { userId: string | null; name: string; agent: { id: string; name: string } | null } | null;
  @ApiProperty() url: string;
  @ApiProperty() canEdit: boolean;
  @ApiProperty({ nullable: true, type: String }) problem: string | null;
}

export class SkillDetailDto extends SkillDto {
  @ApiProperty() instructions: string;
  @ApiProperty({ type: Object }) frontMatter: Record<string, unknown>;
  @ApiProperty({ type: [Object] }) findings: unknown[];
}
