import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDefined, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { PersonRefDto } from '../../runs/dto/runs.dto.js';
import { RUN_STATUSES } from '../../runs/lib/run-types.js';
import { HANDED_REASONS, type HandedReason, LIMITS, RESULT_STATES, type ResultState, SKIP_REASONS, type SkipReason, WEEKDAYS, type Weekday } from '../lib/routine-types.js';

// Lanes, keepers, results and combining copies (contracts/routines.md, "Lanes", "Keeper",
// "Results" and "Combining copies").

const ONE_LINE = /^[^\r\n]*$/;

// --- requests -----------------------------------------------------------------------------------

export class RoutineLaneFolderInputDto {
  @ApiProperty({ format: 'uuid', description: "The lane's team folder." })
  @IsUUID('all')
  teamId: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'Not taken: a lane is a team folder (400).' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all')
  projectId?: string | null;
}

export class RoutineLaneInputValueDto {
  @ApiProperty({ example: 'Project' })
  @IsString()
  @Length(1, LIMITS.laneInputName)
  @Matches(ONE_LINE, { message: "an input's name is one line" })
  name: string;

  @ApiProperty({ example: 'Spring launch' })
  @IsString()
  @Length(1, LIMITS.laneInputValue)
  value: string;
}

export class RoutineLaneInputDto {
  @ApiPropertyOptional({ example: 'ln_4Hq9TzW2aB', description: 'Keeps a lane it has (PATCH); left out for a new lane.' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  id?: string;

  @ApiProperty({ example: 'Fernway' })
  @Trim()
  @IsString()
  @Length(1, LIMITS.laneName)
  @Matches(ONE_LINE, { message: "a lane's name is one line" })
  name: string;

  @ApiProperty({ type: RoutineLaneFolderInputDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => RoutineLaneFolderInputDto)
  folder: RoutineLaneFolderInputDto;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: "The lane's own keeper, who can open its folder; null: the routine's." })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all')
  keeperId?: string | null;

  @ApiPropertyOptional({ type: RoutineLaneInputValueDto, isArray: true, maxItems: LIMITS.laneInputs })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LIMITS.laneInputs)
  @ValidateNested({ each: true })
  @Type(() => RoutineLaneInputValueDto)
  inputs?: RoutineLaneInputValueDto[];
}

export class RoutineDeadlineInputDto {
  @ApiProperty({ example: '11:30', description: 'HH:MM, 24-hour.' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'deadline.time is HH:MM, such as 11:30' })
  time: string;

  @ApiPropertyOptional({ enum: WEEKDAYS, nullable: true, description: 'Null or left out: any day.' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(WEEKDAYS)
  day?: Weekday | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Europe/London', description: "Default: the routine's first schedule's, else UTC." })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(64)
  timeZone?: string | null;
}

export class RoutineKeeperInputDto {
  @ApiProperty({ format: 'uuid', description: 'A member who can open the folders they keep.' })
  @IsUUID('all')
  userId: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'Who gets what the keeper is away for, or hasn’t kept by the deadline.' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all')
  backupUserId?: string | null;

  @ApiPropertyOptional({ type: RoutineDeadlineInputDto, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => RoutineDeadlineInputDto)
  deadline?: RoutineDeadlineInputDto | null;
}

class CombineFolderInputDto {
  @ApiProperty({ format: 'uuid', description: 'The team folder the routine lives in.' })
  @IsUUID('all')
  teamId: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all')
  projectId?: string | null;
}

export class CombineRoutinesDto {
  @ApiProperty({ type: String, format: 'uuid', isArray: true, minItems: 2, maxItems: LIMITS.lanes, description: 'The copies: one lane each.' })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(LIMITS.lanes)
  @IsUUID('all', { each: true })
  routineIds: string[];

  @ApiPropertyOptional({ example: 'Monday client report', description: "Default: the copies' name without their folder's." })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, LIMITS.name)
  @Matches(ONE_LINE, { message: 'name is one line' })
  name?: string;

  @ApiProperty({ type: CombineFolderInputDto, description: 'Where the routine lives: who sees it.' })
  @IsDefined()
  @ValidateNested()
  @Type(() => CombineFolderInputDto)
  folder: CombineFolderInputDto;

  @ApiPropertyOptional({ type: RoutineKeeperInputDto, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => RoutineKeeperInputDto)
  keeper?: RoutineKeeperInputDto | null;
}

// --- responses ----------------------------------------------------------------------------------

export class RoutineLaneFolderDto {
  @ApiProperty({ format: 'uuid' })
  teamId: string;

  @ApiProperty({ type: String, nullable: true, description: 'Always null: a lane is a team folder.' })
  projectId: null;

  @ApiProperty({ example: 'Fernway' })
  name: string;

  @ApiProperty({ example: '/Fernway' })
  path: string;
}

export class RoutineLaneInputValueOutDto {
  @ApiProperty({ example: 'Project' })
  name: string;

  @ApiProperty({ example: 'Spring launch' })
  value: string;
}

export class RoutineLaneDto {
  @ApiProperty({ example: 'ln_4Hq9TzW2aB' })
  id: string;

  @ApiProperty({ example: 'Fernway' })
  name: string;

  @ApiProperty({ type: RoutineLaneFolderDto, nullable: true, description: 'Null when its team folder is gone.' })
  folder: RoutineLaneFolderDto | null;

  @ApiProperty({ type: PersonRefDto, nullable: true, description: "Its own keeper; null: the routine's." })
  keeper: PersonRefDto | null;

  @ApiProperty({ type: RoutineLaneInputValueOutDto, isArray: true })
  inputs: RoutineLaneInputValueOutDto[];
}

export class RoutineDeadlineDto {
  @ApiProperty({ example: '11:30' })
  time: string;

  @ApiProperty({ enum: WEEKDAYS, nullable: true })
  day: Weekday | null;

  @ApiProperty({ example: 'Europe/London' })
  timeZone: string;
}

export class RoutineKeeperDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;

  @ApiProperty({ type: PersonRefDto, nullable: true })
  backup: PersonRefDto | null;

  @ApiProperty({ type: RoutineDeadlineDto, nullable: true })
  deadline: RoutineDeadlineDto | null;
}

export class CombinedIntoDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null when the caller can’t see it.' })
  name: string | null;
}

class ResultLaneDto {
  @ApiProperty({ example: 'ln_4Hq9TzW2aB' })
  id: string;

  @ApiProperty({ example: 'Fernway' })
  name: string;
}

class ResultFolderDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  teamId: string | null;

  @ApiProperty({ example: 'Fernway' })
  name: string;

  @ApiProperty({ example: '/Fernway' })
  path: string;
}

class ResultRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: RUN_STATUSES })
  status: string;
}

class ResultHandedDto {
  @ApiProperty({ type: String, format: 'date-time' })
  at: Date;

  @ApiProperty({ enum: HANDED_REASONS })
  why: HandedReason;
}

class ResultReviewDto {
  @ApiProperty({ example: 1 })
  files: number;

  @ApiProperty({ type: Number, nullable: true })
  kept: number | null;

  @ApiProperty({ type: Number, nullable: true })
  rewound: number | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  handledAt: Date | null;
}

export class RoutineResultDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  firingId: string;

  @ApiProperty({ type: ResultLaneDto, nullable: true, description: 'Null for a routine without lanes.' })
  lane: ResultLaneDto | null;

  @ApiProperty({ type: ResultFolderDto, nullable: true })
  folder: ResultFolderDto | null;

  @ApiProperty({ enum: RESULT_STATES })
  state: ResultState;

  @ApiProperty({ description: 'Its deadline passed before it was handled.' })
  late: boolean;

  @ApiProperty({ enum: SKIP_REASONS, nullable: true })
  reason: SkipReason | null;

  @ApiProperty({ type: String, nullable: true })
  error: string | null;

  @ApiProperty({ type: ResultRunDto, nullable: true })
  run: ResultRunDto | null;

  @ApiProperty({ type: String, nullable: true, example: 'FERN-12' })
  taskId: string | null;

  @ApiProperty({ type: PersonRefDto, nullable: true })
  keeper: PersonRefDto | null;

  @ApiProperty({ type: PersonRefDto, nullable: true, description: 'Who has it in their Inbox now.' })
  holder: PersonRefDto | null;

  @ApiProperty({ type: ResultHandedDto, nullable: true })
  handedOver: ResultHandedDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  dueAt: Date | null;

  @ApiProperty({ type: ResultReviewDto, nullable: true })
  review: ResultReviewDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

class CopyLaneDto {
  @ApiProperty({ format: 'uuid', description: 'The copy this lane comes from.' })
  routineId: string;

  @ApiProperty({ example: 'Fernway' })
  name: string;

  @ApiProperty({ type: RoutineLaneFolderDto })
  folder: RoutineLaneFolderDto;
}

export class CopyGroupDto {
  @ApiProperty({ example: 'Monday client report' })
  name: string;

  @ApiProperty({ type: String, format: 'uuid', isArray: true })
  routineIds: string[];

  @ApiProperty({ type: CopyLaneDto, isArray: true })
  lanes: CopyLaneDto[];

  @ApiProperty({ example: "Write this week's report for {{lane}}." })
  instruction: string;
}
