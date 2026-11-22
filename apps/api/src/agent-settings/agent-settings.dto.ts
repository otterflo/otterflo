import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { MODEL_PROVIDERS } from '../model-providers/model-catalog.js';
import { MODEL_ID_PATTERN } from '../model-providers/model-providers.dto.js';
import { AGENT_ID_PATTERN } from '../runs/agents-catalog.js';
import { BUDGET_LIMITS, RUN_MODES, type RunMode } from '../runs/run-types.js';

export class ModelRefDto {
  @ApiProperty({ enum: MODEL_PROVIDERS, example: 'anthropic' })
  @IsIn(MODEL_PROVIDERS)
  provider: string;

  @ApiProperty({ example: 'claude-sonnet-5-5' })
  @IsString()
  @Matches(MODEL_ID_PATTERN, { message: 'id must be a model id such as claude-sonnet-5-5' })
  id: string;
}

export class BudgetDto {
  @ApiProperty({ example: 500, minimum: 1, maximum: BUDGET_LIMITS.maxCostCents, description: 'Spend limit in US cents.' })
  @IsInt()
  @Min(1)
  @Max(BUDGET_LIMITS.maxCostCents)
  maxCostCents: number;

  @ApiProperty({ example: 30, minimum: 1, maximum: BUDGET_LIMITS.maxMinutes, description: 'Working time limit. Time spent waiting for an approval does not count.' })
  @IsInt()
  @Min(1)
  @Max(BUDGET_LIMITS.maxMinutes)
  maxMinutes: number;
}

export class UpdateAgentSettingsDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'otterflo',
    description: 'The agent for chats that have not picked one: an enabled agent id from `agents`. Null: none.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @Matches(AGENT_ID_PATTERN, { message: 'defaultAgent must be an agent id such as otterflo' })
  defaultAgent?: string | null;

  @ApiPropertyOptional({ type: ModelRefDto, nullable: true, description: "Null: the default provider's first model." })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => ModelRefDto)
  defaultModel?: ModelRefDto | null;

  @ApiPropertyOptional({ type: BudgetDto, nullable: true, description: 'Null: 500 cents and 30 minutes.' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => BudgetDto)
  defaultBudget?: BudgetDto | null;

  @ApiPropertyOptional({
    enum: RUN_MODES,
    nullable: true,
    description: 'The highest mode a run may start in. A start above it answers 403. Null: Full access, so every mode.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(RUN_MODES)
  maxRunMode?: RunMode | null;
}

class AgentOptionDto {
  @ApiProperty({ example: 'otterflo' })
  id: string;

  @ApiProperty({ example: 'Otterflo' })
  name: string;

  @ApiProperty({ example: 'otterflo', description: 'The runtime that runs it. `otterflo` is the built-in agent.' })
  harness: string;

  @ApiProperty({ description: 'The built-in agent, which needs no sandbox.' })
  builtIn: boolean;

  @ApiProperty({
    description:
      'Whether runs can use it on this server now. A coding agent is on while an agent worker can run it: its sandbox provider is set up ' +
      'and its image is on the machine.',
  })
  enabled: boolean;
}

export class AgentSettingsDto {
  @ApiProperty({ type: String, nullable: true, example: 'otterflo' })
  defaultAgent: string | null;

  @ApiProperty({ type: ModelRefDto, description: 'The model runs use unless they pick another.' })
  defaultModel: ModelRefDto;

  @ApiProperty({ type: BudgetDto })
  defaultBudget: BudgetDto;

  @ApiProperty({ enum: RUN_MODES, example: 'full_access', description: 'The highest mode a run may start in. Default full_access.' })
  maxRunMode: RunMode;

  @ApiProperty({ type: AgentOptionDto, isArray: true, description: 'The agents a run can use.' })
  agents: AgentOptionDto[];
}
