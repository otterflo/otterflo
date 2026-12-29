import { EFFORTS, type Effort } from '../lib/effort.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RunFallbackDto, RunLocationDto, RunWaitingDto } from '../../run-locations/dto/run-locations.dto.js';
import { RunHelperDto, RunHelpersWaitDto, RunSwarmDto } from '../../swarms/dto/run-swarm-fields.dto.js';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import {
  RUN_KINDS,
  PERMISSION_MODES,
  type PermissionMode,
  PLAN_STATUSES,
  type PlanStatus,
  RUN_MODES,
  RUN_STATUSES,
  SANDBOX_KINDS,
  type RunKind,
  type RunMode,
  type RunStatus,
  type SandboxKind,
} from '../lib/run-types.js';

class RunAgentDto {
  @ApiProperty({ example: 'otterflo' })
  id: string;

  @ApiProperty({ example: 'Otterflo' })
  name: string;

  @ApiProperty({
    example: 'otterflo',
    description: 'The runtime that runs the agent: `otterflo` is the built-in agent; other ids are coding agents. Ids come from packages/agent-registry.',
  })
  harness: string;
}

class RunModelDto {
  @ApiProperty({ example: 'anthropic' })
  provider: string;

  @ApiProperty({ example: 'claude-sonnet-5-5' })
  id: string;
}

class RunBudgetDto {
  @ApiProperty({ example: 500 })
  maxCostCents: number;

  @ApiProperty({ example: 30 })
  maxMinutes: number;
}

class RunUsageDto {
  @ApiProperty({ example: 1200 })
  inputTokens: number;

  @ApiProperty({ example: 340 })
  outputTokens: number;

  @ApiProperty({ type: Number, nullable: true, example: 1.47, description: 'Null when the model has no price in the price table.' })
  costCents: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 240, description: "Seconds of Otterflo's standard sandbox (2 vCPUs, 2 GiB), for runs on its time; null elsewhere. Only where the server counts sandbox time (contracts/run-locations.md)." })
  sandboxSeconds?: number | null;
}

class RunSandboxDto {
  @ApiProperty({
    enum: [...SANDBOX_KINDS, 'mac', 'server', 'machine'],
    description:
      '`mac`: the person\'s own Mac (`where: "mac:<id>"`), with their own agent (Claude Code, Codex, Antigravity). `machine`: the person\'s own cloud machine (`where: "machine"`), Claude Code on their own Claude plan.',
  })
  kind: SandboxKind | 'mac' | 'server' | 'machine';

  @ApiPropertyOptional({ format: 'uuid', description: 'With `kind: "machine"`: the person\'s cloud machine.' })
  machineId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'With `kind: "runner"` or `"mac"`: the remote runner or Mac the run was sent to (`where: "runner:<id>"` or `"mac:<id>"`).',
  })
  runnerId?: string;

  @ApiPropertyOptional({ example: "Alex's MacBook Pro", description: 'With `kind: "mac"`: the Mac\'s name when the run started.' })
  name?: string;

  @ApiPropertyOptional({
    example: 'Your Claude plan',
    description:
      'With `kind: "mac"`: what clients show instead of a cost, fixed at start: "Your Claude plan", "Your ChatGPT plan", "Your OpenAI API key" ' +
      '(Codex signed in with the person\'s own OpenAI API key) or "Your Google plan". Absent on a Mac run started before 2026-11-28.',
  })
  plan?: string;
}

export class PersonRefDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class RunFileChangeDto {
  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({
    example: '/General/plan.md',
    description: "The path the run changed, as `changedFiles` has it; for a file whose team folder has another name since, or that came from a folder the caller can't open, where it is now.",
  })
  path: string;

  @ApiProperty({ example: 4, description: "The run's last version of the file." })
  version: number;

  @ApiProperty({ example: 2, description: "The version before the run's first save of it; 0 when the run made the file." })
  baseVersion: number;

  @ApiProperty({ type: Number, nullable: true, example: 12, description: "Lines added from `baseVersion` to `version`. Null when the file isn't text or is too large to compare." })
  added: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 3 })
  removed: number | null;
}

/** What a run changed, file by file, once it was counted. */
export class RunFileChangesDto {
  @ApiProperty({ type: [RunFileChangeDto], description: 'Each file once, at most 200, never empty.' })
  files: RunFileChangeDto[];

  @ApiProperty({ type: Number, nullable: true, example: 12, description: 'Lines added in these files together. Null when none of them was counted.' })
  added: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 3 })
  removed: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  countedAt: string;
}

export class RunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ enum: RUN_KINDS })
  kind: RunKind;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'MKT-12' })
  taskId: string | null;

  @ApiProperty({ type: RunAgentDto })
  agent: RunAgentDto;

  @ApiProperty({ type: RunModelDto })
  model: RunModelDto;

  @ApiProperty({ type: PersonRefDto, description: "The person the run acts for. Their access is the ceiling for the agent's." })
  startedBy: PersonRefDto;

  @ApiProperty({ enum: RUN_STATUSES })
  status: RunStatus;

  @ApiProperty({
    enum: RUN_MODES,
    description: 'How much the agent may do without asking, on top of the tool rules: Ask before changes, Accept edits, Auto (the default) or Full access.',
  })
  mode: RunMode;

  @ApiProperty({
    enum: EFFORTS,
    description: 'How hard the person asked the agent to work (contracts/model-routing.md, "Effort"): low, medium (the default), high, xhigh, max or ultra.',
  })
  effort: Effort;

  @ApiProperty({
    description:
      'The run is on Auto (contracts/model-routing.md): the built-in agent picks the model for each request, and its events say which (`model.routed`). `model` is then its default.',
  })
  auto: boolean;

  @ApiProperty({ description: 'The run plans first (contracts/agent-runs.md, "Plan first"): it changes nothing until a person approves its plan, then works in `mode`.' })
  planFirst: boolean;

  @ApiProperty({
    enum: PLAN_STATUSES,
    nullable: true,
    description: '`planning` until a person approves its plan (every change tool is off meanwhile), then `approved`. Null for a run that doesn\'t plan first.',
  })
  planStatus: PlanStatus | null;

  @ApiProperty({
    enum: PERMISSION_MODES,
    nullable: true,
    description:
      '`ask`: every tool that changes something asks for this run, on top of `mode` (contracts/agent-runs.md, "Ask"); with plan first, once its plan is approved. Null: `mode`\'s rules as they are.',
  })
  permissionMode: PermissionMode | null;

  @ApiProperty({ type: RunBudgetDto })
  budget: RunBudgetDto;

  @ApiProperty({ type: RunUsageDto })
  usage: RunUsageDto;

  @ApiProperty({ type: RunSandboxDto, nullable: true, description: 'Where a coding agent runs. Null for the built-in agent, which always runs in a sandbox on the server\'s own runner.' })
  sandbox: RunSandboxDto | null;

  @ApiProperty({ type: String, nullable: true, description: 'Set when the run ends.' })
  summary: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Set when the run failed.' })
  error: string | null;

  @ApiProperty({ type: String, isArray: true, example: ['/General/plan.md'] })
  changedFiles: string[];

  @ApiPropertyOptional({
    type: RunFileChangesDto,
    nullable: true,
    description:
      'On `GET /v1/runs/:runId` only: what the run changed, file by file, counted a moment after it ends. For a chat\'s run, the files in team folders the caller can open now, and ' +
      'numbers for those alone. Null until it is counted, for older runs, and when there is no file to list.',
  })
  fileChanges?: RunFileChangesDto | null;

  @ApiProperty({
    type: String,
    isArray: true,
    example: [],
    description: "Workspace paths someone else saved during the run, so the agent's version was not saved.",
  })
  conflicts: string[];

  @ApiProperty({
    description:
      "True when the caller is an owner or admin looking at someone else's chat run: they see that it exists, its agent, status " +
      'and cost, but not its summary, error, files or events.',
  })
  contentHidden: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '/Marketing/Tasks/MKT-1 Draft launch emails.md',
    description: 'A fix run\'s file (contracts/agent-runs.md, "Fix with agent"). Null for other runs, and with `contentHidden`.',
  })
  path: string | null;

  @ApiPropertyOptional({ type: RunLocationDto, nullable: true, description: 'Where the run is placed or ran (contracts/run-locations.md).' })
  location?: RunLocationDto | null;

  @ApiPropertyOptional({ type: RunFallbackDto, nullable: true })
  fallback?: RunFallbackDto | null;

  @ApiPropertyOptional({ type: Object, nullable: true, description: '`{ runId }` on a run a move started.' })
  movedFrom?: { runId: string } | null;

  @ApiPropertyOptional({ type: RunWaitingDto, nullable: true })
  waiting?: RunWaitingDto | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'The routine that started the run (contracts/routines.md), or null.' })
  routineId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The routine's firing that started the run, or null." })
  firingId: string | null;

  @ApiProperty({
    description:
      "Created while the workspace's agentPosts was on: the agent talks to people with post_message, and its events are its session " +
      '(contracts/agent-runs.md, "Posts and the session").',
  })
  posts: boolean;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The session whose sandbox the run works in (contracts/agent-runs.md, "Sessions"), or null: a run sent to a remote runner.',
  })
  sessionId: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The run that started this one with start_helpers (contracts/agent-swarms.md, \"Run\"), or null: a top-level run, or a local agent's helper.",
  })
  parentRunId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The tree's top lead, or null for a top-level run and a local agent's helper." })
  rootRunId: string | null;

  @ApiProperty({ example: 0, description: '0 for a top-level run, 1 for a helper, 2 for a helper\'s helper.' })
  depth: number;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The swarm a helper belongs to; null otherwise. The swarm a run leads is `swarm.id` (a depth-1 helper at depth limit 2 has both).',
  })
  swarmId: string | null;

  @ApiProperty({
    type: RunHelperDto,
    nullable: true,
    description: "On helpers: its swarm, its lead, its scope, how its code combines, its slice and its attempt. Null otherwise. A chat lead's chat is never named.",
  })
  helper: RunHelperDto | null;

  @ApiProperty({ type: RunSwarmDto, nullable: true, description: "On leads: their helpers by state, and the pool they reserved and spent. Null otherwise." })
  swarm: RunSwarmDto | null;

  @ApiProperty({
    type: RunHelpersWaitDto,
    nullable: true,
    description: "While the run is `waiting_helpers`: since when, until what, and which helpers. Null otherwise. (`waiting` is a different field, for a run waiting for its place.)",
  })
  helpersWait: RunHelpersWaitDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finishedAt: Date | null;
}

export class ListRunsQueryDto {
  @ApiPropertyOptional({
    example: 'active',
    description: '`active` (queued, running, waiting for an approval or for the agents it started), `all`, or statuses separated by commas. Default all.',
  })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({
    enum: ['me'],
    description: "`me`: only the runs the caller started, chat and task runs alike. Every member may ask for their own; the rest of the list is for owners and admins.",
  })
  @IsOptional()
  @IsIn(['me'])
  startedBy?: 'me';
}
