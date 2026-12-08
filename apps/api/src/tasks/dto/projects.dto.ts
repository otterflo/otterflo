import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { TEAM_NAME_REGEX } from '../../teams/dto/teams.dto.js';
import { IsCalendarDate, RefDto } from './tasks.dto.js';
import { PROJECT_STATUSES, type ProjectStatus } from '../lib/project-file.js';

const NAME_MESSAGE = 'name can\'t contain "/", "\\" or control characters, and can\'t be "." or ".."';

export class CreateProjectDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  teamId: string;

  @ApiProperty({ example: 'Spring launch', maxLength: 100, description: "Also the name of its folder, in the team's Projects/ folder. Not `Tasks` or `Projects`." })
  @Trim()
  @IsString()
  @Length(1, 100)
  @Matches(TEAM_NAME_REGEX, { message: NAME_MESSAGE })
  name: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'A member of the workspace.' })
  @IsOptional()
  @IsUUID()
  lead?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-12-15' })
  @IsOptional()
  @IsCalendarDate()
  targetDate?: string | null;

  @ApiPropertyOptional({ enum: PROJECT_STATUSES, default: 'planned' })
  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: ProjectStatus;
}

export class UpdateProjectDto {
  @ApiPropertyOptional({ example: 'Summer launch', maxLength: 100, description: 'Renames its folder too, where it is. Not `Tasks` or `Projects`.' })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 100)
  @Matches(TEAM_NAME_REGEX, { message: NAME_MESSAGE })
  name?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'null clears it.' })
  @IsOptional()
  @IsUUID()
  lead?: string | null;

  @ApiPropertyOptional({ enum: PROJECT_STATUSES })
  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: ProjectStatus;

  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-12-15', description: 'null clears it.' })
  @IsOptional()
  @IsCalendarDate()
  targetDate?: string | null;
}

export class ListProjectsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  teamId?: string;
}

class ProgressDto {
  @ApiProperty({ example: 3, description: 'Tasks in Done.' })
  done: number;

  @ApiProperty({ example: 8, description: 'Tasks, not counting canceled ones.' })
  total: number;
}

export class ProjectDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  teamId: string | null;

  @ApiProperty({ example: 'Spring launch', description: "The folder's name." })
  name: string;

  @ApiProperty({ enum: PROJECT_STATUSES, nullable: true })
  status: ProjectStatus | null;

  @ApiProperty({ type: RefDto, nullable: true })
  lead: RefDto | null;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-15' })
  targetDate: string | null;

  @ApiProperty({ example: '/Marketing/Projects/Spring launch', description: "The project's folder." })
  path: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The project's folder in the storage service." })
  nodeId: string | null;

  @ApiProperty({ type: ProgressDto })
  progress: ProgressDto;

  @ApiProperty({ type: String, nullable: true, description: 'Why project.md could not be read.' })
  error: string | null;

  @ApiProperty({ type: String, nullable: true, example: '🌱', description: "The project's icon from project.md (contracts/icons-and-design-links.md), or null." })
  icon: string | null;
}
