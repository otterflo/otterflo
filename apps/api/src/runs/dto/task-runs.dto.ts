import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { ModelRefDto } from '../../agent-settings/dto/agent-settings.dto.js';
import { safeText } from '../../common/lib/safe-text.js';
import { RunDto } from './runs.dto.js';
import { EFFORTS, type Effort } from '../lib/effort.js';
import { AGENT_ID_PATTERN } from '../lib/agents-catalog.js';
import { CHECK_NAME_MAX } from '../lib/check-fix.js';
import { BUDGET_LIMITS, PERMISSION_MODES, type PermissionMode, RUN_MODES, RUN_WHERE_PATTERN, SANDBOX_KINDS, type RunMode, type RunWhere } from '../lib/run-types.js';

export class RunBudgetInputDto {
  @ApiPropertyOptional({ example: 200, minimum: 1, maximum: BUDGET_LIMITS.maxCostCents, description: 'Spend limit in US cents.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(BUDGET_LIMITS.maxCostCents)
  maxCostCents?: number;

  @ApiPropertyOptional({
    example: 15,
    minimum: 1,
    maximum: BUDGET_LIMITS.maxMinutes,
    description: 'Working time limit. Time spent waiting for an approval does not count.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(BUDGET_LIMITS.maxMinutes)
  maxMinutes?: number;
}

/** "Fix the failing check" (contracts/github.md, "Fixing a failed check"): checked before the run starts. */
export class FixesCheckInputDto {
  @ApiProperty({ example: 482, description: "A pull request linked to the task (GET /v1/tasks/{taskId}/pull-requests)." })
  @IsInt()
  @Min(1)
  pullRequest: number;

  @ApiProperty({ example: 'tests', description: "A check that failed on the pull request's head commit, by its name on GitHub." })
  @IsString()
  @Length(1, CHECK_NAME_MAX)
  check: string;
}

/** The most characters of `note`. */
export const MAX_NOTE = 4_000;

/** `POST /v1/tasks/:taskId/runs`. */
export class StartTaskRunDto {
  @ApiProperty({
    example: 'otterflo',
    description: 'An enabled agent id (GET /v1/workspaces/{id}/agent-settings lists the agents). Assistants that work over MCP are assigned instead.',
  })
  @IsString()
  @Matches(AGENT_ID_PATTERN, { message: 'agent must be an agent id such as otterflo' })
  agent: string;

  @ApiPropertyOptional({
    type: ModelRefDto,
    description: "Default: the workspace's default model. Auto (`{ provider: \"auto\", id: \"auto\" }`) for the built-in agent only (contracts/model-routing.md).",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ModelRefDto)
  model?: ModelRefDto;

  @ApiPropertyOptional({
    type: String,
    example: 'runner:3f8e1c2a-0000-4000-8000-000000000001',
    description:
      `Where the agent runs: ${SANDBOX_KINDS.join(', ')}, a remote runner as \`runner:<runnerId>\`, your own Mac as \`mac:<runnerId>\` (contracts/remote-runners.md), or your own cloud machine as \`machine\` (Claude Code on your own Claude plan; contracts/agent-runs.md). ` +
      "Default docker. The built-in agent takes only a named runner: otherwise it runs on the server's own runner.",
  })
  @IsOptional()
  @Matches(RUN_WHERE_PATTERN, { message: 'where must be docker, runner, desktop, hosted, auto, cloud, runner:<runnerId>, mac:<runnerId>, server:<runnerId> or machine' })
  where?: RunWhere;

  @ApiPropertyOptional({ type: RunBudgetInputDto, description: "Merged over the workspace's default budget." })
  @IsOptional()
  @ValidateNested()
  @Type(() => RunBudgetInputDto)
  budget?: RunBudgetInputDto;

  @ApiPropertyOptional({
    enum: RUN_MODES,
    default: 'auto',
    description:
      'Auto (the default, lowered to the workspace\'s highest mode): changes that can be undone run, and deleting, sending, spending and access changes ask. ' +
      'Ask before changes: every change asks. Accept edits: file, task and code edits run; other changes ask. ' +
      'Full access: nothing asks. Tools that are Off stay off in every mode.',
  })
  @IsOptional()
  @IsIn(RUN_MODES)
  mode?: RunMode;

  @ApiPropertyOptional({
    enum: EFFORTS,
    description: 'How hard the agent works (contracts/model-routing.md, "Effort"). Default: your default, else the workspace\'s, else medium.',
  })
  @IsOptional()
  @IsIn(EFFORTS)
  effort?: Effort;

  @ApiPropertyOptional({
    default: false,
    description:
      'Plan first (contracts/agent-runs.md, "Plan first"): the agent researches without changing anything, proposes a plan with propose_plan, and works in `mode` once you approve it. ' +
      "Not on a person's own Mac, server or cloud machine (400).",
  })
  @IsOptional()
  @IsBoolean()
  planFirst?: boolean;

  @ApiPropertyOptional({
    enum: PERMISSION_MODES,
    description:
      '`ask`: every tool that changes something asks you first, whatever `mode` lets run (contracts/agent-runs.md, "Ask"); reads keep their rules and Off stays off. ' +
      'With planFirst, once you approve the plan. Left out: `mode`\'s rules as they are.',
  })
  @IsOptional()
  @IsIn(PERMISSION_MODES)
  permissionMode?: PermissionMode;

  @ApiPropertyOptional({
    type: FixesCheckInputDto,
    description:
      'The run fixes a failed check on the task\'s pull request ("Fix the failing check"). The API checks the pull request is linked to ' +
      'the task and the check failed on GitHub (400 otherwise), tells the agent, and marks the run: secrets for fixing failed checks reach it.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => FixesCheckInputDto)
  fixesCheck?: FixesCheckInputDto;

  @ApiPropertyOptional({
    example: 'Make it shorter, and drop the second table.',
    minLength: 1,
    maxLength: MAX_NOTE,
    description:
      'What you ask for now, such as a change to what an earlier run made (contracts/tasks-api.md, "Words for the agent"): saved as your comment on the task, ' +
      "and told to the agent after the task's own instruction. When the run doesn't start, nothing is saved.",
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? safeText(value).trim() : value))
  @IsString()
  @Length(1, MAX_NOTE)
  note?: string;
}

/** At most this many tasks in one `POST /v1/workspaces/:id/task-runs` (contracts/github.md, "Running several at once"). */
export const MAX_BATCH_TASKS = 20;

/** `POST /v1/workspaces/:id/task-runs`: one agent, mode and place for several tasks. */
export class StartTaskRunsDto {
  @ApiProperty({ type: String, isArray: true, example: ['ENG-12', 'ENG-14'], description: `The tasks to start, at most ${MAX_BATCH_TASKS}.` })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BATCH_TASKS)
  @IsString({ each: true })
  @Length(1, 64, { each: true })
  taskIds: string[];

  @ApiPropertyOptional({ example: 'claude-code', description: "An enabled agent id. Default: the workspace's default agent." })
  @IsOptional()
  @IsString()
  @Matches(AGENT_ID_PATTERN, { message: 'agent must be an agent id such as otterflo' })
  agent?: string;

  @ApiPropertyOptional({ enum: RUN_MODES, default: 'auto' })
  @IsOptional()
  @IsIn(RUN_MODES)
  mode?: RunMode;

  @ApiPropertyOptional({ default: false, description: 'Each run plans first, as for one task (contracts/agent-runs.md, "Plan first").' })
  @IsOptional()
  @IsBoolean()
  planFirst?: boolean;

  @ApiPropertyOptional({ enum: PERMISSION_MODES, description: 'Each run asks before every change, as for one task (contracts/agent-runs.md, "Ask").' })
  @IsOptional()
  @IsIn(PERMISSION_MODES)
  permissionMode?: PermissionMode;

  @ApiPropertyOptional({ type: String, example: 'auto', description: 'Where each run goes, as for one task: each is placed on its own.' })
  @IsOptional()
  @Matches(RUN_WHERE_PATTERN, { message: 'where must be docker, runner, desktop, hosted, auto, cloud, runner:<runnerId>, mac:<runnerId>, server:<runnerId> or machine' })
  where?: RunWhere;
}

export class StartedTaskRunDto {
  @ApiProperty({ example: 'ENG-12' })
  taskId: string;

  @ApiProperty({ type: RunDto })
  run: RunDto;
}

export class SkippedTaskRunDto {
  @ApiProperty({ example: 'ENG-14' })
  taskId: string;

  @ApiProperty({ example: 'Claude Code is already working on ENG-14 for Alex Morgan. Wait for it to finish, or stop it.', description: "The single start's own words." })
  reason: string;
}

export class StartedTaskRunsDto {
  @ApiProperty({ type: StartedTaskRunDto, isArray: true })
  started: StartedTaskRunDto[];

  @ApiProperty({ type: SkippedTaskRunDto, isArray: true })
  skipped: SkippedTaskRunDto[];
}
