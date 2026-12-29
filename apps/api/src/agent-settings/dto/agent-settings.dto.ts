import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AGENT_KINDS, type AgentKind } from '@otterflo/agent-registry';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, registerDecorator, type ValidationArguments, ValidateIf, ValidateNested } from 'class-validator';
import { MESSAGE_FIELDS, type MessageField } from '../../chats/lib/message-fields.js';
import { MODEL_PROVIDERS } from '../../model-providers/lib/model-catalog.js';
import { MODEL_ID_PATTERN } from '../../model-providers/dto/model-providers.dto.js';
import { AUTO_MODEL } from '../../model-providers/lib/routing-catalog.js';
import { EFFORTS, type Effort } from '../../runs/lib/effort.js';
import { AGENT_ID_PATTERN } from '../../runs/lib/agents-catalog.js';
import { BUDGET_LIMITS, RUN_MODES, type RunMode, SERVER_PERMISSION_MODES, type ServerPermissionMode } from '../../runs/lib/run-types.js';
import { HelpersSettingsDto, UpdateHelpersSettingsDto } from '../../swarms/dto/helpers-settings.dto.js';

export const UNAVAILABLE_REASONS = ['not_installed', 'unverified', 'no_sandbox'] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

/** A model provider, or `auto` for Auto (`{ provider: "auto", id: "auto" }`, contracts/model-routing.md). */
const MODEL_REF_PROVIDERS = [...MODEL_PROVIDERS, AUTO_MODEL.provider] as const;

/** Auto is `{ provider: "auto", id: "auto" }` only: no other id goes with the provider `auto`. */
function IsAutoIdForAuto(): PropertyDecorator {
  return (target, propertyName) =>
    registerDecorator({
      name: 'isAutoIdForAuto',
      target: target.constructor,
      propertyName: String(propertyName),
      options: { message: 'id must be auto when provider is auto' },
      validator: {
        validate: (value: unknown, args: ValidationArguments) => (args.object as { provider?: unknown }).provider !== AUTO_MODEL.provider || value === AUTO_MODEL.id,
      },
    });
}

export class ModelRefDto {
  @ApiProperty({
    enum: MODEL_REF_PROVIDERS,
    example: 'anthropic',
    description: '`{ "provider": "auto", "id": "auto" }` is Auto: the built-in agent picks the model for each request (contracts/model-routing.md).',
  })
  @IsIn(MODEL_REF_PROVIDERS)
  provider: string;

  @ApiProperty({ example: 'claude-sonnet-5-5' })
  @IsString()
  @Matches(MODEL_ID_PATTERN, { message: 'id must be a model id such as claude-sonnet-5-5' })
  @IsAutoIdForAuto()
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

const CAP_DESCRIPTION = 'The largest maxCostCents a run of this role may start with, in US cents.';

/** `runBudgetCaps`: the largest run budget each role may start (contracts/spend.md). */
export class RunBudgetCapsDto {
  @ApiProperty({ example: 500, minimum: 1, maximum: BUDGET_LIMITS.maxCostCents, description: `${CAP_DESCRIPTION} Default: the workspace's default budget.` })
  member: number;

  @ApiProperty({ example: 5_000, minimum: 1, maximum: BUDGET_LIMITS.maxCostCents, description: `${CAP_DESCRIPTION} Default 5000.` })
  admin: number;

  @ApiProperty({ example: 100_000, minimum: 1, maximum: BUDGET_LIMITS.maxCostCents, description: `${CAP_DESCRIPTION} Default 100000.` })
  owner: number;
}

/** A change to the caps: a role left out stays as it is; null goes back to its default. */
export class UpdateRunBudgetCapsDto {
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: BUDGET_LIMITS.maxCostCents })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(BUDGET_LIMITS.maxCostCents)
  member?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: BUDGET_LIMITS.maxCostCents })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(BUDGET_LIMITS.maxCostCents)
  admin?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: BUDGET_LIMITS.maxCostCents })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(BUDGET_LIMITS.maxCostCents)
  owner?: number | null;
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

  @ApiPropertyOptional({
    type: ModelRefDto,
    nullable: true,
    description: "Null: the default provider's first model. Auto: the built-in agent's runs that name no model run on Auto; other agents' on the first model.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => ModelRefDto)
  defaultModel?: ModelRefDto | null;

  @ApiPropertyOptional({
    enum: EFFORTS,
    nullable: true,
    description: 'The effort of runs whose start, chat and person name none (contracts/model-routing.md, "Effort"). Null: medium.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(EFFORTS)
  defaultEffort?: Effort | null;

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

  @ApiPropertyOptional({
    type: ModelRefDto,
    nullable: true,
    description:
      "The model for an agent's small, quick calls (Claude Code's small fast model). Used by runs on the same provider. " +
      "Null: the run's provider's small model, else the run's model.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => ModelRefDto)
  fastModel?: ModelRefDto | null;

  @ApiPropertyOptional({
    type: UpdateRunBudgetCapsDto,
    nullable: true,
    description: 'Owners only (403 for admins). The largest run budget each role may start; null for a role, or for all, goes back to the default.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => UpdateRunBudgetCapsDto)
  runBudgetCaps?: UpdateRunBudgetCapsDto | null;

  @ApiPropertyOptional({
    type: Boolean,
    nullable: true,
    description:
      'Agents talk in posts: runs created from now on post to people with post_message, and their steps are their session ' +
      '(contracts/agent-runs.md, "Posts and the session"). Runs already created keep the old way. Null: off, the default.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsBoolean()
  agentPosts?: boolean | null;

  @ApiPropertyOptional({
    type: UpdateHelpersSettingsDto,
    nullable: true,
    description:
      'Runs that start runs (contracts/agent-swarms.md, "Limits"): a value left out stays as it is, null goes back to its default, ' +
      "and `helpers: null` takes them all back. Values above a column's most answer 400.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => UpdateHelpersSettingsDto)
  helpers?: UpdateHelpersSettingsDto | null;
}

/** @deprecated `GET /v1/workspaces/:id/agents` lists agents with the workspace's switch. */
class AgentOptionDto {
  @ApiProperty({ example: 'otterflo' })
  id: string;

  @ApiProperty({ example: 'Otterflo' })
  name: string;

  @ApiProperty({ example: 'otterflo', description: 'The runtime that runs it. `otterflo` is the built-in agent.' })
  harness: string;

  @ApiProperty({ description: 'The built-in agent, which every server can run: it needs no image to be installed or verified.' })
  builtIn: boolean;

  @ApiProperty({
    description:
      'Whether runs can use it on this server now. A coding agent is on while a runner can run it: its sandbox provider is set up ' +
      'and its image is on the machine.',
  })
  enabled: boolean;
}

export class AgentSettingsDto {
  @ApiProperty({ type: String, nullable: true, example: 'otterflo' })
  defaultAgent: string | null;

  @ApiProperty({ type: ModelRefDto, description: 'The model runs use unless they pick another: a model, or Auto when an owner or admin set it.' })
  defaultModel: ModelRefDto;

  @ApiProperty({ enum: EFFORTS, nullable: true, description: 'The workspace\'s default effort; null: medium.' })
  defaultEffort: Effort | null;

  @ApiProperty({ type: BudgetDto })
  defaultBudget: BudgetDto;

  @ApiProperty({ enum: RUN_MODES, example: 'full_access', description: 'The highest mode a run may start in. Default full_access.' })
  maxRunMode: RunMode;

  @ApiProperty({
    enum: SERVER_PERMISSION_MODES,
    isArray: true,
    example: ['auto', 'ask'],
    description:
      'The permission modes runs on this server take (contracts/agent-runs.md, "Ask"): `auto`, the default, sent as no `permissionMode`, and `ask`. ' +
      'A client offers Ask only when this lists it. They run on every place a run can go.',
  })
  permissionModes: ServerPermissionMode[];

  @ApiProperty({
    enum: MESSAGE_FIELDS,
    isArray: true,
    example: ['about', 'answer'],
    description:
      'What a chat message may say here besides its words, files and agent (contracts/product-api.md, "Chats"): `about`, what it is about, and ' +
      '`answer`, false for the people in the chat only. A client sends one only when this lists it: an unknown field is refused.',
  })
  messageFields: MessageField[];

  @ApiProperty({
    type: ModelRefDto,
    nullable: true,
    description: "The model for agents' small, quick calls. Null: the run's provider's small model, else the run's model.",
  })
  fastModel: ModelRefDto | null;

  @ApiProperty({
    type: RunBudgetCapsDto,
    description: 'The largest maxCostCents a run may start with, by the role of its person. A run above it answers 403 run_budget_over_cap.',
  })
  runBudgetCaps: RunBudgetCapsDto;

  @ApiProperty({
    description: 'Agents talk in posts, for runs created while it is on (contracts/agent-runs.md, "Posts and the session"). Default false.',
  })
  agentPosts: boolean;

  @ApiProperty({ type: HelpersSettingsDto, description: 'Runs that start runs (contracts/agent-swarms.md, "Limits"), with the defaults filled in.' })
  helpers: HelpersSettingsDto;

  @ApiProperty({
    type: AgentOptionDto,
    isArray: true,
    deprecated: true,
    description:
      'Deprecated: use GET /v1/workspaces/:id/agents. The built-in and coding agents, with `enabled` meaning this server can run the agent now.',
  })
  agents: AgentOptionDto[];
}

/** A model's price today, in US dollars per million tokens. */
export class AgentModelPriceDto {
  @ApiProperty({ example: 2 })
  input: number;

  @ApiProperty({ example: 10 })
  output: number;
}

export class AgentModelDto {
  @ApiProperty({ example: 'claude-sonnet-5-5' })
  id: string;

  @ApiProperty({ example: 'Claude Sonnet 5.5' })
  name: string;

  @ApiProperty({ example: 'anthropic', description: 'Its provider: start a run with `model: { provider, id }`.' })
  provider: string;

  @ApiPropertyOptional({
    type: AgentModelPriceDto,
    nullable: true,
    description: "Today's price for a call of ordinary length, in US dollars per million tokens, from Otterflo's price table. Null when the table has none (Auto, a workspace's own endpoint).",
  })
  price?: AgentModelPriceDto | null;
}

/** An agent as pickers and the agent settings list it (`GET /v1/workspaces/:id/agents`). */
export class AgentEntryDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;

  @ApiProperty({ enum: AGENT_KINDS, description: '`builtin` and `coding` agents start on tasks and chats; `mcp` assistants are assigned and work over MCP.' })
  kind: AgentKind;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'claude-code',
    description: 'A file name, without its extension, in the agent logos of the brand kit. Null for the built-in agent, which uses the Otterflo mark.',
  })
  logo: string | null;

  @ApiProperty()
  builtIn: boolean;

  @ApiProperty({
    description: 'Otterflo can start it on this server: the built-in agent, or a verified coding agent whose image is on a runner with Docker sandboxes. Always false for mcp agents.',
  })
  available: boolean;

  @ApiProperty({
    enum: UNAVAILABLE_REASONS,
    nullable: true,
    description: 'Why a coding agent cannot start: `unverified` (not yet run end to end), `no_sandbox` (no runner runs sandboxes), `not_installed` (its image is on no runner). Null when available, and for mcp agents.',
  })
  unavailableReason: UnavailableReason | null;

  @ApiProperty({ description: "The workspace's switch, on by default. For mcp agents it only decides whether pickers offer them." })
  enabled: boolean;

  @ApiProperty({ description: "It uses the person's own account or plan, on their machine or a runner." })
  personalSignIn: boolean;

  @ApiProperty({
    type: AgentModelDto,
    isArray: true,
    description:
      'Models a run of this agent can pick here. Empty for agents that bring their own. The built-in agent\'s start with Auto (`{ id: "auto", name: "Auto", provider: "auto" }`) when the workspace can use more than one model Auto ranks (contracts/model-routing.md).',
  })
  models: AgentModelDto[];

  @ApiProperty({ type: String, isArray: true, example: ['anthropic'], description: 'Model provider ids its runs can use, as in model providers.' })
  modelProviders: string[];
}

export class UpdateAgentDto {
  @ApiProperty({ description: 'Turn the agent on or off for this workspace.' })
  @IsBoolean()
  enabled: boolean;
}
