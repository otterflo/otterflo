import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, Length, Matches } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { RUNNER_KEEP_AWAKE, RUNNER_WHEN_AWAY, type RunnerKeepAwake, type RunnerWhenAway } from '../lib/runner-types.js';

/** `POST /v1/workspaces/:id/runners`. */
export class CreateRunnerDto {
  @ApiProperty({ example: 'Build box', maxLength: 60 })
  @Trim()
  @IsString()
  @Length(1, 60)
  name: string;
}

/** `PATCH /v1/runners/:runnerId`: a new name, and for a person's Mac its "If this Mac sleeps". */
export class UpdateRunnerDto {
  @ApiPropertyOptional({ example: 'Warehouse Mac mini', maxLength: 60 })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 60)
  name?: string;

  @ApiPropertyOptional({ enum: RUNNER_WHEN_AWAY, description: "A Mac's: offer Finish in Otterflo cloud while it's away (ask), or only wait." })
  @IsOptional()
  @IsIn(RUNNER_WHEN_AWAY)
  whenAway?: RunnerWhenAway;

  @ApiPropertyOptional({ enum: RUNNER_KEEP_AWAKE, description: "A Mac's \"Keep this Mac awake for runs\": while a run goes and it is plugged in (the default), while a run goes, whenever it is plugged in, or never." })
  @IsOptional()
  @IsIn(RUNNER_KEEP_AWAKE)
  keepAwake?: RunnerKeepAwake;

  @ApiPropertyOptional({ description: "A team server's \"Members can send runs here\" (contracts/run-locations.md). Owners and admins." })
  @IsOptional()
  @IsBoolean()
  members?: boolean;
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

  @ApiProperty({ type: Object, nullable: true, description: "A person's Mac: { userId, name }, whose it is. Null for a workspace runner." })
  person: { userId: string; name: string } | null;

  @ApiProperty({ enum: RUNNER_WHEN_AWAY, nullable: true, description: "A Mac's \"If this Mac sleeps\". Null for a workspace runner." })
  whenAway: RunnerWhenAway | null;

  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      "A Mac's agents' accounts from its last heartbeat, by harness: { \"claude-code\": { version, plan, email, method }, codex: { … } }, as each agent's own CLI reports them. Never a credential. Null for a workspace runner.",
  })
  accounts: Record<string, { version: string | null; plan: string | null; email: string | null; method: string | null }> | null;

  @ApiProperty({
    type: Object,
    nullable: true,
    deprecated: true,
    description: "A Mac's Claude Code from its last heartbeat: { version, plan, email }, as Claude Code reports them. Never a credential. Use `accounts`.",
  })
  claudeCode: { version: string | null; plan: string | null; email: string | null } | null;

  @ApiProperty({ enum: ['workspace', 'mac', 'server'], description: 'A team server, a person\'s Mac, or a person\'s own server (contracts/run-locations.md).' })
  kind: 'workspace' | 'mac' | 'server';

  @ApiProperty({ description: 'A team server members may send runs to. False for anything else.' })
  members: boolean;

  @ApiProperty({ enum: RUNNER_KEEP_AWAKE, nullable: true, description: "A Mac's \"Keep this Mac awake for runs\". Null for anything but a Mac." })
  keepAwake: RunnerKeepAwake | null;

  @ApiProperty({ type: Object, nullable: true, description: 'A server\'s health from its last heartbeat: { docker, runtime, view, sessions, diskFreeMb, memoryFreeMb, images }. Null for a Mac.' })
  health: Record<string, unknown> | null;

  @ApiProperty({ type: String, nullable: true, enum: ['awake', 'sleeping', 'quitting'], description: "A Mac's last word on being away. Null for a server." })
  state: string | null;

  @ApiProperty({ description: 'Its version is below the oldest release this server gives work to: Settings says it needs an update (contracts/run-locations.md, "Updates").' })
  needsUpdate: boolean;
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

  @ApiPropertyOptional({
    type: Object,
    description:
      "A person's Mac: { \"<harness>\": { version, plan, email, method } } for each agent it lists, as the agent's own CLI reports them. Cleaned, not refused.",
  })
  @IsOptional()
  @IsObject()
  accounts?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: Object,
    deprecated: true,
    description: "A person's Mac, from an app before 2026-11-28: { version, plan, email } of its Claude Code. Stands for accounts[\"claude-code\"]. Cleaned, not refused.",
  })
  @IsOptional()
  @IsObject()
  claudeCode?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: ['awake', 'sleeping', 'quitting'], description: "A Mac: sent as macOS announces sleep or the app quits, so the API knows at once. A workspace runner's is ignored." })
  @IsOptional()
  @IsString()
  state?: string;

  @ApiPropertyOptional({ type: Object, description: 'A Mac: { source: "ac" | "battery", batteryPercent, keepingAwake }. Cleaned, not refused.' })
  @IsOptional()
  @IsObject()
  power?: Record<string, unknown>;

  @ApiPropertyOptional({ type: String, isArray: true, description: 'A Mac: the ids of runs that changed files in a repo folder.' })
  @IsOptional()
  @IsArray()
  repoRuns?: unknown[];

  @ApiPropertyOptional({ type: Object, description: 'A server: { docker, runtime, view, sessions, diskFreeMb, memoryFreeMb, images }. Cleaned, not refused.' })
  @IsOptional()
  @IsObject()
  health?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'It mounts the workspace view on its host.' })
  @IsOptional()
  @IsBoolean()
  view?: boolean;

  @ApiPropertyOptional({ description: 'It keeps sessions with pause.' })
  @IsOptional()
  @IsBoolean()
  sessions?: boolean;
}

export interface HeartbeatAnswer {
  runner: { id: string; name: string; workspaceId: string };
  heartbeatSeconds: number;
  /** The release this server names, and the oldest one it takes work from, once it has read its feed (contracts/run-locations.md, "Updates"). */
  latestVersion?: string;
  minVersion?: string | null;
}

export interface ClaimAnswer {
  runId: string;
  lease: string;
}

export type WorkItem =
  | { type: 'run'; runId: string }
  | { type: 'source'; request: Record<string, unknown> }
  | { type: 'control'; control: Record<string, unknown> }
  | { type: 'session'; session: { id: string; action: 'end'; reason: string | null } };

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
