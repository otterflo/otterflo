import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';

/** `POST /v1/workspaces/:id/runners`. */
export class CreateRunnerDto {
  @ApiProperty({ example: 'Build box', maxLength: 60 })
  @Trim()
  @IsString()
  @Length(1, 60)
  name: string;
}

/** `PATCH /v1/runners/:runnerId`. */
export class RenameRunnerDto {
  @ApiProperty({ example: 'Warehouse Mac mini', maxLength: 60 })
  @Trim()
  @IsString()
  @Length(1, 60)
  name: string;
}

export class RunnerSourceRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Production replica' })
  name: string;
}

export class RunnerServesDto {
  @ApiProperty({ type: String, isArray: true, example: ['opencode', 'otterflo'], description: 'Harness ids whose image is on the machine.' })
  agents: string[];

  @ApiProperty({ type: String, isArray: true, example: ['anthropic'], description: 'Model providers it has keys or an address for.' })
  models: string[];

  @ApiProperty({ description: 'Docker answers on the machine.' })
  sandbox: boolean;

  @ApiProperty({ type: RunnerSourceRefDto, isArray: true, description: "The workspace's sources it serves and has settings for." })
  sources: RunnerSourceRefDto[];
}

export class RunnerDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ example: 'Build box' })
  name: string;

  @ApiProperty({ example: 'ofrn_a1B2c3D', description: 'The start of its token, to tell tokens apart.' })
  tokenStart: string;

  @ApiProperty({ enum: ['online', 'offline'], description: 'Online: a heartbeat or a poll in the last 60 seconds.' })
  status: 'online' | 'offline';

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastSeenAt: Date | null;

  @ApiProperty({ type: String, nullable: true, example: '0.1.0' })
  version: string | null;

  @ApiProperty({ type: RunnerServesDto, description: 'From its last heartbeat.' })
  serves: RunnerServesDto;

  @ApiProperty({ example: 1, description: 'Its runs that are queued, running or waiting for an approval.' })
  activeRuns: number;

  @ApiProperty({ type: Object, nullable: true, description: '{ userId, name }' })
  createdBy: { userId: string; name: string } | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class CreatedRunnerDto extends RunnerDto {
  @ApiProperty({ example: 'ofrn_…', description: 'The runner token. Shown this once: the runner sends it as its bearer token.' })
  token: string;
}

/** `POST /v1/runner/heartbeat`. Lists are cleaned, not refused: an older or newer runner may send more. */
export class HeartbeatDto {
  @ApiPropertyOptional({ example: '0.1.0' })
  @IsOptional()
  @IsString()
  @Length(0, 40)
  @Matches(/^[\w.+-]*$/, { message: 'version must be a version such as 0.1.0' })
  version?: string;

  @ApiPropertyOptional({ type: String, isArray: true })
  @IsOptional()
  @IsArray()
  agents?: unknown[];

  @ApiPropertyOptional({ type: String, isArray: true })
  @IsOptional()
  @IsArray()
  models?: unknown[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  sandbox?: boolean;

  @ApiPropertyOptional({ type: String, isArray: true })
  @IsOptional()
  @IsArray()
  sources?: unknown[];

  @ApiPropertyOptional({ type: String, isArray: true, description: 'The run ids it holds now.' })
  @IsOptional()
  @IsArray()
  runs?: unknown[];
}

export interface HeartbeatAnswer {
  runner: { id: string; name: string; workspaceId: string };
  heartbeatSeconds: number;
}

export interface ClaimAnswer {
  runId: string;
  lease: string;
}

export type WorkItem =
  | { type: 'run'; runId: string }
  | { type: 'source'; request: Record<string, unknown> }
  | { type: 'control'; control: Record<string, unknown> };

export interface WorkAnswer {
  cursor: string;
  items: WorkItem[];
}

/** `POST /v1/runner/runs/:runId/events`. */
export class RemoteEventsDto {
  @ApiProperty({ type: Object, isArray: true, description: '[{ type, data }], at most 100, in order.' })
  @IsArray()
  events: unknown[];
}
