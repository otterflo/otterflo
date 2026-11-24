import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateNested } from 'class-validator';
import { ModelRefDto } from '../../agent-settings/dto/agent-settings.dto.js';
import { AGENT_ID_PATTERN } from '../lib/agents-catalog.js';
import { BUDGET_LIMITS, RUN_MODES, RUN_WHERE_PATTERN, SANDBOX_KINDS, type RunMode, type RunWhere } from '../lib/run-types.js';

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

/** `POST /v1/tasks/:taskId/runs`. */
export class StartTaskRunDto {
  @ApiProperty({
    example: 'otterflo',
    description: 'An enabled agent id (GET /v1/workspaces/{id}/agent-settings lists the agents). Assistants that work over MCP are assigned instead.',
  })
  @IsString()
  @Matches(AGENT_ID_PATTERN, { message: 'agent must be an agent id such as otterflo' })
  agent: string;

  @ApiPropertyOptional({ type: ModelRefDto, description: "Default: the workspace's default model." })
  @IsOptional()
  @ValidateNested()
  @Type(() => ModelRefDto)
  model?: ModelRefDto;

  @ApiPropertyOptional({
    type: String,
    example: 'runner:3f8e1c2a-0000-4000-8000-000000000001',
    description:
      `Where the agent runs: ${SANDBOX_KINDS.join(', ')}, or a remote runner as \`runner:<runnerId>\` (contracts/remote-runners.md). ` +
      "Default docker. The built-in agent takes only a named runner: otherwise it runs on the server's own runner.",
  })
  @IsOptional()
  @Matches(RUN_WHERE_PATTERN, { message: 'where must be docker, runner, desktop, hosted or runner:<runnerId>' })
  where?: RunWhere;

  @ApiPropertyOptional({ type: RunBudgetInputDto, description: "Merged over the workspace's default budget." })
  @IsOptional()
  @ValidateNested()
  @Type(() => RunBudgetInputDto)
  budget?: RunBudgetInputDto;

  @ApiPropertyOptional({
    enum: RUN_MODES,
    default: 'ask_before_changes',
    description:
      'Ask before changes: the tool rules as they are. Accept edits: file and task edits run without asking. ' +
      'Full access: nothing asks. Tools that are Off stay off in every mode.',
  })
  @IsOptional()
  @IsIn(RUN_MODES)
  mode?: RunMode;
}
