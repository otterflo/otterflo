import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { TEAM_COLORS, type TeamColor } from '../lib/team-colors.js';
import { TEAM_ICONS, type TeamIcon } from '../lib/team-icons.js';
import { TEAM_KEY_PATTERN, TEAM_KEY_REGEX } from '../lib/team-key.js';

/** Team names are folder names: no "/", "\" or control characters, and not "." or "..". */
export const TEAM_NAME_REGEX = /^(?!\.{1,2}$)[^/\\\u0000-\u001f\u007f]+$/;
const TEAM_NAME_MESSAGE = 'name can\'t contain "/", "\\" or control characters, and can\'t be "." or ".."';

/** Keys are written in upper case: "mkt" is read as "MKT". */
const UpperCase = () => Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value));
const TEAM_KEY_MESSAGE = 'key must be 2–5 letters, such as MKT';

export class CreateTeamDto {
  @ApiProperty({ example: 'Marketing', minLength: 1, maxLength: 64, description: 'Also the name of its folder.' })
  @Trim()
  @IsString()
  @Length(1, 64)
  @Matches(TEAM_NAME_REGEX, { message: TEAM_NAME_MESSAGE })
  name: string;

  @ApiProperty({ enum: TEAM_COLORS, example: 'violet' })
  @IsIn(TEAM_COLORS)
  color: TeamColor;

  @ApiPropertyOptional({ enum: TEAM_ICONS, example: 'megaphone', description: 'What its square shows. Made from the name when omitted.' })
  @IsOptional()
  @IsIn(TEAM_ICONS)
  icon?: TeamIcon;

  @ApiPropertyOptional({
    example: 'MKT',
    pattern: TEAM_KEY_PATTERN,
    description: 'The prefix of the team\'s task IDs (MKT-12). Made from the name when omitted.',
  })
  @IsOptional()
  @UpperCase()
  @IsString()
  @Matches(TEAM_KEY_REGEX, { message: TEAM_KEY_MESSAGE })
  key?: string;
}

export class UpdateTeamDto {
  @ApiPropertyOptional({ example: 'Growth', minLength: 1, maxLength: 64, description: 'Renames its folder too.' })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 64)
  @Matches(TEAM_NAME_REGEX, { message: TEAM_NAME_MESSAGE })
  name?: string;

  @ApiPropertyOptional({ enum: TEAM_COLORS })
  @IsOptional()
  @IsIn(TEAM_COLORS)
  color?: TeamColor;

  @ApiPropertyOptional({ enum: TEAM_ICONS })
  @IsOptional()
  @IsIn(TEAM_ICONS)
  icon?: TeamIcon;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '🎄',
    description:
      "The teamspace's icon: an emoji, `icon:<name>:<color>` or `upload:<id>`; null for the default. Anyone who can open the teamspace may set it alone; people only (contracts/icons-and-design-links.md).",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  customIcon?: string | null;

  @ApiPropertyOptional({
    example: 'GRO',
    pattern: TEAM_KEY_PATTERN,
    description: 'New tasks use the new key. Existing tasks keep their IDs.',
  })
  @IsOptional()
  @UpperCase()
  @IsString()
  @Matches(TEAM_KEY_REGEX, { message: TEAM_KEY_MESSAGE })
  key?: string;
}

export class AddTeamMemberDto {
  @ApiProperty({ format: 'uuid', description: 'A member of the workspace.' })
  @IsUUID()
  userId: string;
}

export class TeamDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Marketing' })
  name: string;

  @ApiProperty({ example: 'MKT', pattern: TEAM_KEY_PATTERN, description: "The prefix of the team's task IDs (MKT-12)." })
  key: string;

  @ApiProperty({ enum: TEAM_COLORS })
  color: TeamColor;

  @ApiProperty({ enum: TEAM_ICONS, example: 'megaphone', description: 'What its square shows.' })
  icon: TeamIcon;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '🎄',
    description: "The teamspace's own icon (emoji, `icon:<name>:<color>` or `upload:<id>`), drawn in place of its square's mark; null for the default.",
  })
  customIcon: string | null;

  @ApiProperty({ format: 'uuid', description: "The team's folder (share root) in the storage service." })
  rootId: string;

  @ApiProperty({ description: 'General: every member of the workspace belongs to it.' })
  isGeneral: boolean;

  @ApiProperty({ example: 3 })
  memberCount: number;

  @ApiProperty({ description: 'Whether the caller belongs to the team.' })
  isMember: boolean;
}
