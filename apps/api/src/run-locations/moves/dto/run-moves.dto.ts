import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsString, IsUUID, Matches } from 'class-validator';
import { RunDto } from '../../../runs/dto/runs.dto.js';
import { PLACE_WHERE_PATTERN } from '../../lib/places.js';

/** At most this many runs in one `POST /v1/workspaces/:id/runs/move` (contracts/github.md, "Running several at once"). */
export const MAX_BATCH_MOVES = 20;

/** `POST /v1/workspaces/:id/runs/move`: several runs to one place. */
export class MoveRunsDto {
  @ApiProperty({ type: String, isArray: true, format: 'uuid', description: `The runs to move, at most ${MAX_BATCH_MOVES}.` })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BATCH_MOVES)
  @IsUUID('all', { each: true })
  runIds: string[];

  @ApiProperty({ example: 'cloud', description: 'The place to finish them at: `cloud`, `mac:<id>`, `server:<id>` or `runner:<id>`.' })
  @IsString()
  @Matches(PLACE_WHERE_PATTERN, { message: 'where must be cloud, mac:<id>, server:<id> or runner:<id>' })
  where: string;
}

export class MovedRunDto {
  @ApiProperty({ format: 'uuid', description: 'The run that moved.' })
  runId: string;

  @ApiProperty({ type: RunDto, description: 'The new run carrying it on.' })
  run: RunDto;
}

export class SkippedMoveDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty({ example: "This run isn't waiting for a place.", description: "The single move's own words." })
  reason: string;
}

export class MovedRunsDto {
  @ApiProperty({ type: MovedRunDto, isArray: true })
  moved: MovedRunDto[];

  @ApiProperty({ type: SkippedMoveDto, isArray: true })
  skipped: SkippedMoveDto[];
}
