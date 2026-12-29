import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { ConnectionInputDto } from '../../sources/dto/sources.dto.js';
import { LEVELS, type Level, MASKS, type Mask } from '../../sources/lib/source-types.js';
import { TEAM_NAME_REGEX } from '../../teams/dto/teams.dto.js';
import { TEAM_COLORS, type TeamColor } from '../../teams/lib/team-colors.js';
import { TEAM_ICONS, type TeamIcon } from '../../teams/lib/team-icons.js';
import { SLUG_PATTERN, SLUG_REGEX, SLUG_RULES_MESSAGE } from '../../workspaces/lib/slug.js';
import { LOGO_UPLOAD_BYTES, LOGO_UPLOAD_TYPES, type LogoUploadType } from '../lib/logo-file.js';
import { BUSINESS_TYPES, type BusinessType, STEPS, type Step } from '../lib/onboarding-types.js';
import { STARTER_PATTERN } from '../lib/team-suggestions.js';

// --- lookups -------------------------------------------------------------------------------

export class StartLookupDto {
  @ApiPropertyOptional({ example: 'alex@acme.example', description: 'Required when signed out. Signed in, the session’s address is used.' })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(3, 254)
  email?: string;

  @ApiPropertyOptional({ example: 'acme.example', description: 'The site to read instead of the email’s domain.' })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 2048)
  website?: string;
}

// --- company -------------------------------------------------------------------------------

// The rules of its fields, the same when it is confirmed and when it is changed.
const ONE_LINE = /^[^\u0000-\u001f\u007f]+$/;
const NameRules = () => applyDecorators(Trim(), IsString(), Length(1, 100), Matches(ONE_LINE, { message: "name can't contain control characters" }));
const ShortNameRules = () => applyDecorators(Trim(), IsString(), Length(1, 64), Matches(ONE_LINE, { message: "shortName can't contain control characters" }));
const DescriptionRules = () => applyDecorators(Trim(), IsString(), Length(1, 300));
const ColorsRules = () => applyDecorators(IsArray(), ArrayMaxSize(6), Matches(/^#[0-9a-fA-F]{6}$/, { each: true, message: 'each color must be #RRGGBB' }));
const SlugRules = () => applyDecorators(Trim(), IsString(), Matches(SLUG_REGEX, { message: SLUG_RULES_MESSAGE }));
const LogoDataRules = () => applyDecorators(IsString(), MaxLength(Math.ceil((LOGO_UPLOAD_BYTES * 4) / 3) + 8));

export class LogoInputDto {
  @ApiPropertyOptional({ enum: ['lookup'], description: 'The lookup’s pick.' })
  @IsOptional()
  @IsIn(['lookup'])
  from?: 'lookup';

  @ApiPropertyOptional({ description: 'One of the lookup’s logoCandidates.' })
  @IsOptional()
  @IsString()
  @Length(1, 2048)
  url?: string;

  @ApiPropertyOptional({ description: 'A dropped file, base64, at most 1 MB decoded.' })
  @IsOptional()
  @LogoDataRules()
  data?: string;

  @ApiPropertyOptional({ enum: LOGO_UPLOAD_TYPES })
  @IsOptional()
  @IsIn(LOGO_UPLOAD_TYPES)
  mediaType?: LogoUploadType;
}

export class ConfirmCompanyDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Leave out to start blank.' })
  @IsOptional()
  @IsUUID()
  lookupId?: string;

  @ApiProperty({ example: 'Acme Software', maxLength: 100 })
  @NameRules()
  name: string;

  @ApiPropertyOptional({ example: 'Acme', maxLength: 64, description: 'The workspace’s name.' })
  @IsOptional()
  @ShortNameRules()
  shortName?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 300 })
  @IsOptional()
  @DescriptionRules()
  description?: string | null;

  @ApiPropertyOptional({ enum: BUSINESS_TYPES, default: 'other' })
  @IsOptional()
  @IsIn(BUSINESS_TYPES)
  businessType?: BusinessType;

  @ApiPropertyOptional({ type: String, isArray: true, example: ['#1F7A4D'], description: 'At most 6, the accent first.' })
  @IsOptional()
  @ColorsRules()
  colors?: string[];

  @ApiPropertyOptional({ type: LogoInputDto, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => LogoInputDto)
  logo?: LogoInputDto | null;

  @ApiPropertyOptional({ type: String, isArray: true, example: ['intercom'], description: 'The lookup’s tools to keep. Default all.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  tools?: string[];

  @ApiPropertyOptional({ default: true, description: 'Keep the enrichment finding (Size and place).' })
  @IsOptional()
  @IsBoolean()
  enrichment?: boolean;

  @ApiPropertyOptional({
    example: 'acme',
    pattern: SLUG_PATTERN,
    description:
      "The workspace's address, WEB_URL/w/{slug}, with the rules of PATCH /v1/workspaces/{id}: 400 when it breaks them or is reserved, " +
      '409 when another workspace has or had it. Made from the name when omitted.',
  })
  @IsOptional()
  @SlugRules()
  slug?: string;
}

/** A field a change may leave out; null isn't leaving it out. */
const LeftOutOr = (rules: PropertyDecorator) => applyDecorators(ValidateIf((_, value) => value !== undefined), rules);

export class LogoFileDto {
  @ApiProperty({ description: 'The file, base64, at most 1 MB decoded.' })
  @LogoDataRules()
  data: string;

  @ApiProperty({ enum: LOGO_UPLOAD_TYPES })
  @IsIn(LOGO_UPLOAD_TYPES)
  mediaType: LogoUploadType;
}

/** What changes of the company during setup, at least one of them: what is left out stays as it is. */
export class ChangeCompanyDto {
  @ApiPropertyOptional({ example: 'Acme Software', maxLength: 100 })
  @LeftOutOr(NameRules())
  name?: string;

  @ApiPropertyOptional({ example: 'Acme', maxLength: 64, description: 'The workspace’s name.' })
  @LeftOutOr(ShortNameRules())
  shortName?: string;

  @ApiPropertyOptional({ example: 'acme', pattern: SLUG_PATTERN, description: 'The workspace’s address, as in PATCH /v1/workspaces/{id}. The old one keeps opening it.' })
  @LeftOutOr(SlugRules())
  slug?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 300, description: 'Null takes the line away.' })
  @IsOptional()
  @DescriptionRules()
  description?: string | null;

  @ApiPropertyOptional({ enum: BUSINESS_TYPES })
  @LeftOutOr(IsIn(BUSINESS_TYPES))
  businessType?: BusinessType;

  @ApiPropertyOptional({ type: String, isArray: true, example: ['#1F7A4D'], description: 'All of them, at most 6, the main one first. Empty takes them away.' })
  @LeftOutOr(ColorsRules())
  colors?: string[];

  @ApiPropertyOptional({ type: LogoFileDto, nullable: true, description: 'Null takes the logo away.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => LogoFileDto)
  logo?: LogoFileDto | null;
}

// --- steps ---------------------------------------------------------------------------------

export class SetStepDto {
  @ApiProperty({ enum: STEPS })
  @IsIn(STEPS)
  step: Step;
}

export class MarkStepDto {
  @ApiProperty({ enum: ['done', 'skipped'] })
  @IsIn(['done', 'skipped'])
  status: 'done' | 'skipped';
}

// --- teams ---------------------------------------------------------------------------------

export class OnboardingTeamDto {
  @ApiProperty({ example: 'Clinic support', maxLength: 64 })
  @Trim()
  @IsString()
  @Length(1, 64)
  @Matches(TEAM_NAME_REGEX, { message: 'name can\'t contain "/", "\\" or control characters, and can\'t be "." or ".."' })
  name: string;

  @ApiPropertyOptional({ enum: TEAM_COLORS })
  @IsOptional()
  @IsIn(TEAM_COLORS)
  color?: TeamColor;

  @ApiPropertyOptional({ enum: TEAM_ICONS })
  @IsOptional()
  @IsIn(TEAM_ICONS)
  icon?: TeamIcon;

  @ApiPropertyOptional({ type: String, isArray: true, example: ['help-center/', 'macros.md'], description: 'Folders (name/) and Markdown files (name.md). At most 6.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @Matches(STARTER_PATTERN, { each: true, message: 'each starter must be a folder (name/) or a Markdown file (name.md)' })
  starters?: string[];
}

export class ConfirmTeamsDto {
  @ApiProperty({ type: OnboardingTeamDto, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => OnboardingTeamDto)
  teams: OnboardingTeamDto[];
}

// --- domain join ---------------------------------------------------------------------------

export class PutDomainJoinDto {
  @ApiProperty()
  @IsBoolean()
  enabled: boolean;
}

// --- tools ---------------------------------------------------------------------------------

export class OnboardingDatabaseDto {
  @ApiProperty({ example: 'acme-prod', maxLength: 80 })
  @Trim()
  @IsString()
  @Length(1, 80)
  name: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The team folder it is mounted in. Default General.' })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiProperty({ type: ConnectionInputDto })
  @ValidateNested()
  @Type(() => ConnectionInputDto)
  connection: ConnectionInputDto;

  @ApiPropertyOptional({ type: String, isArray: true, example: ['public'] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @Matches(/^[A-Za-z_][A-Za-z0-9_$]{0,62}$/, { each: true, message: 'each schema must be a schema name' })
  schemas?: string[];
}

export class DatabaseColumnDto {
  @ApiProperty({ example: 'public' })
  @IsString()
  @Length(1, 63)
  schema: string;

  @ApiProperty({ example: 'patients' })
  @IsString()
  @Length(1, 63)
  table: string;

  @ApiProperty({ example: 'email' })
  @IsString()
  @Length(1, 63)
  column: string;

  @ApiProperty({ enum: LEVELS })
  @IsIn(LEVELS)
  level: Level;

  @ApiPropertyOptional({ enum: MASKS })
  @IsOptional()
  @IsIn(MASKS)
  mask?: Mask;
}

export class DatabaseRulesDto {
  @ApiPropertyOptional({ type: DatabaseColumnDto, isArray: true, description: 'Overrides, by column.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => DatabaseColumnDto)
  columns?: DatabaseColumnDto[];
}

export class UploadsDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'The team folder to make Uploads in. Default General.' })
  @IsOptional()
  @IsUUID()
  teamId?: string;
}
