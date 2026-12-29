import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { PersonRefDto } from '../../runs/dto/runs.dto.js';
import { LIMITS, PAUSED_REASONS, type PausedReason } from '../lib/routine-types.js';
import { VERSION_KINDS, type VersionKind } from '../lib/routine-versions.js';

// The record of a routine's changes (contracts/routines.md, "Changes").

export class ListRoutineVersionsQueryDto {
  @ApiPropertyOptional({ minimum: 1, description: 'A `version` of this list: the ones before it.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  before?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: LIMITS.versionsKept, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(LIMITS.versionsKept)
  limit?: number;
}

class VersionAgentDto {
  @ApiProperty({ example: 'otterflo' })
  id: string;

  @ApiProperty({ example: 'Otterflo' })
  name: string;
}

export class RoutineVersionDto {
  @ApiProperty({ example: 4, description: '1, 2, 3 per routine, as the caller counts them: a change made in a folder they can’t open isn’t in the list, and leaves no gap.' })
  version: number;

  @ApiProperty({ enum: VERSION_KINDS })
  kind: VersionKind;

  @ApiProperty({ enum: PAUSED_REASONS, nullable: true, description: 'For `paused`: why.' })
  reason: PausedReason | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at: Date;

  @ApiProperty({ type: PersonRefDto, nullable: true, description: 'Null: Otterflo itself.' })
  by: PersonRefDto | null;

  @ApiProperty({ type: VersionAgentDto, nullable: true, description: 'The agent that did it for them.' })
  agent: VersionAgentDto | null;

  @ApiProperty({ type: String, isArray: true, example: ['instruction', 'triggers'], description: 'For `changed`: the fields, by PATCH’s names, or `webhookSecret`. More may come.' })
  fields: string[];

  @ApiProperty({
    type: Object,
    nullable: true,
    description: 'Those fields before the change, in the shape PATCH takes: its owner undoes it by sending them. Null for a change that brought it here from a folder the caller can’t open.',
  })
  before: Record<string, unknown> | null;

  @ApiProperty({ type: Object, nullable: true })
  after: Record<string, unknown> | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'The chat it was asked in, for those who can open it.' })
  chatId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'The agent’s run, for those who can open its chat.' })
  runId: string | null;
}

export class RoutineVersionsDto {
  @ApiProperty({ type: RoutineVersionDto, isArray: true, description: 'Newest first.' })
  items: RoutineVersionDto[];

  @ApiProperty({ description: 'There are more before the last one.' })
  hasMore: boolean;
}
