import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { COUNTED_KINDS, type CountedKind, REF_PATTERN } from '../lib/sandbox-time.js';

export class SandboxSizeDto {
  @ApiProperty({ example: 2, minimum: 1, maximum: 64 })
  @IsInt()
  @Min(1)
  @Max(64)
  vcpus: number;

  @ApiProperty({ example: 2048, minimum: 256, maximum: 262144 })
  @IsInt()
  @Min(256)
  @Max(262_144)
  memoryMb: number;
}

/** One minute (or less) of one counted sandbox. */
export class SandboxMinuteDto {
  @ApiProperty({ example: 'isbx_3x9k2:29765212', description: '`<sandboxId>:<minute>`: the same minute again is stored once.' })
  @IsString()
  @Matches(REF_PATTERN)
  ref: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  workspaceId: string;

  @ApiProperty({ enum: COUNTED_KINDS })
  @IsIn(COUNTED_KINDS)
  kind: CountedKind;

  @ApiProperty({ type: SandboxSizeDto })
  @ValidateNested()
  @Type(() => SandboxSizeDto)
  size: SandboxSizeDto;

  @ApiProperty({ example: 'e2b' })
  @IsString()
  @Matches(/^[a-z0-9-]{1,20}$/)
  provider: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'us-east-1' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  region?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  sessionId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  machineId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'The run that was working, when one was.' })
  @IsOptional()
  @IsUUID()
  runId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: "A cloud machine's person, for its own time (no run)." })
  @IsOptional()
  @IsUUID()
  userId?: string | null;

  @ApiProperty({ example: 60, minimum: 1, maximum: 60, description: 'Seconds it ran in that minute.' })
  @IsInt()
  @Min(1)
  @Max(60)
  seconds: number;

  @ApiProperty({ format: 'date-time', description: 'The minute it counts in.' })
  @IsISO8601({ strict: true })
  at: string;
}

/** A daily gauge of paused sandboxes and machines: metered, never counted against the plan's time. */
export class SandboxPausedDto {
  @ApiProperty({ example: 'isbx_3x9k2:20261128' })
  @IsString()
  @Matches(REF_PATTERN)
  ref: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  workspaceId: string;

  @ApiProperty({ example: 4.5 })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  gibHours: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  sessionId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  machineId?: string | null;

  @ApiProperty({ format: 'date-time', description: 'The day it counts in.' })
  @IsISO8601({ strict: true })
  at: string;
}

/** `POST /internal/sandbox-time/records`: what hosted Otterflo's runners send, at most 500 at once. */
export class RecordSandboxTimeDto {
  @ApiPropertyOptional({ type: SandboxMinuteDto, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SandboxMinuteDto)
  records?: SandboxMinuteDto[];

  @ApiPropertyOptional({ type: SandboxPausedDto, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SandboxPausedDto)
  paused?: SandboxPausedDto[];
}

export class SandboxTimeAnswer {
  @ApiProperty({ description: 'Rows stored now: three per minute (standard, vCPU and GiB seconds), one per gauge.' })
  accepted: number;

  @ApiProperty({ description: 'Rows that were stored already (a retry).' })
  duplicates: number;
}
