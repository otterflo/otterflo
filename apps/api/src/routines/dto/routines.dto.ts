import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ModelRefDto } from '../../agent-settings/dto/agent-settings.dto.js';
import { Trim } from '../../common/dto/common.dto.js';
import { PersonRefDto } from '../../runs/dto/runs.dto.js';
import { AGENT_ID_PATTERN } from '../../runs/lib/agents-catalog.js';
import { NAMED_WHERE } from '../../runs/lib/run-types.js';
import { EFFORTS, type Effort } from '../../runs/lib/effort.js';
import { BUDGET_LIMITS, RUN_MODES, RUN_STATUSES, type RunMode } from '../../runs/lib/run-types.js';
import { TASK_STATUSES } from '../../tasks/lib/task-file.js';
import {
  ACTION_KINDS,
  ROUTINE_STATES,
  type RoutineState,
  EVENT_KINDS,
  FIRING_KINDS,
  FIRING_STATUSES,
  type FiringKind,
  type FiringStatus,
  LIMITS,
  NOTICE_REASONS,
  type NoticeReason,
  PAUSED_REASONS,
  type PausedReason,
  SKIP_REASONS,
  type SkipReason,
  TRIGGER_KINDS,
  type TriggerKind,
  CONDITION_FIELDS,
  CONDITION_OPS,
  PLUGIN_EVENTS,
} from '../lib/routine-types.js';
import { GITHUB_TRIGGER_EVENTS } from '../../github/lib/github-types.js';
import { CombinedIntoDto, RoutineKeeperDto, RoutineKeeperInputDto, RoutineLaneDto, RoutineLaneInputDto, RoutineResultDto } from './routine-lanes.dto.js';

/** What `on` takes: changes for event triggers, GitHub's events for GitHub triggers. */
const TRIGGER_ON = [...EVENT_KINDS, ...GITHUB_TRIGGER_EVENTS];

const ONE_LINE = /^[^\r\n]*$/;

// --- requests -----------------------------------------------------------------------------------

export class RoutineFolderInputDto {
  @ApiProperty({ format: 'uuid', description: 'The team folder.' })
  @IsUUID('all')
  teamId: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'A project folder inside the team folder.' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all')
  projectId?: string | null;
}

export class RoutineAgentInputDto {
  @ApiProperty({ example: 'otterflo', description: 'An agent this server can start and the workspace has on.' })
  @IsString()
  @Matches(AGENT_ID_PATTERN, { message: 'agent.id must be an agent id such as otterflo' })
  id: string;

  @ApiPropertyOptional({
    type: ModelRefDto,
    description: "Default: the workspace's default model, saved as it is now. Auto (`{ provider: \"auto\", id: \"auto\" }`) for the built-in agent only.",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ModelRefDto)
  model?: ModelRefDto;

  @ApiPropertyOptional({
    enum: EFFORTS,
    nullable: true,
    description: 'The effort its runs start at (contracts/model-routing.md, "Effort"). Null: its owner\'s default, else the workspace\'s. Left out: as it was.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(EFFORTS)
  effort?: Effort | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'runner:3f8e1c2a-0000-4000-8000-000000000001',
    description: "A remote runner its runs go to (contracts/remote-runners.md); null: the deployment's runners. Left out: as it was.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  // `mac:<id>` passes here so the service can refuse it in plain words (403): routines never run on someone's Mac.
  @Matches(NAMED_WHERE, { message: 'agent.where must be auto, cloud or runner:<runnerId>' })
  where?: `runner:${string}` | `mac:${string}` | `server:${string}` | 'auto' | 'cloud' | null;
}

export class RoutineBudgetInputDto {
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: BUDGET_LIMITS.maxCostCents, description: "US cents; null: the workspace's default." })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(BUDGET_LIMITS.maxCostCents)
  maxCostCents?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: BUDGET_LIMITS.maxMinutes, description: "Working minutes; null: the workspace's default." })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(BUDGET_LIMITS.maxMinutes)
  maxMinutes?: number | null;
}

export class RoutineActionInputDto {
  @ApiProperty({ enum: ACTION_KINDS, default: 'chat' })
  @IsIn(ACTION_KINDS)
  kind: 'chat' | 'task';

  @ApiPropertyOptional({ example: 'Weekly report {{date}}', description: 'For `task`: the title template. `{{date}}`, `{{time}}`, `{{trigger}}`, `{{routine}}`.' })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, LIMITS.title)
  @Matches(ONE_LINE, { message: 'action.title is one line' })
  title?: string;

  @ApiPropertyOptional({ description: "For `task`: the task's description, with the same placeholders." })
  @IsOptional()
  @IsString()
  @MaxLength(LIMITS.taskDescription)
  description?: string;

  @ApiPropertyOptional({ enum: TASK_STATUSES, default: 'todo', description: "For `task`: the task's status before the run moves it to In progress." })
  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: string;
}

export class RoutineTriggerInputDto {
  @ApiPropertyOptional({ description: 'Keeps the id of a trigger of the same kind (PATCH).' })
  @IsOptional()
  @IsString()
  @Length(1, 64)
  id?: string;

  @ApiProperty({ enum: TRIGGER_KINDS })
  @IsIn(TRIGGER_KINDS)
  kind: TriggerKind;

  @ApiPropertyOptional({ example: '0 9 * * 1', description: 'For `schedule`: five cron fields, at most every 5 minutes.' })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  cron?: string;

  @ApiPropertyOptional({ example: 'Europe/London', default: 'UTC', description: 'For `schedule`: an IANA time zone.' })
  @IsOptional()
  @IsString()
  @Length(1, 64)
  timeZone?: string;

  @ApiPropertyOptional({
    enum: TRIGGER_ON,
    isArray: true,
    description: 'For `event`: the changes it listens to. For `github`: `pull_request.comment`, `check.failed` or both.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TRIGGER_ON.length)
  @IsIn(TRIGGER_ON, { each: true })
  on?: string[];

  @ApiPropertyOptional({ type: String, nullable: true, example: 'reports/**/*.csv', description: "For `event`: a glob relative to the routine's folder." })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @Length(1, LIMITS.glob)
  path?: string | null;

  @ApiPropertyOptional({ enum: TASK_STATUSES, isArray: true, nullable: true, description: "For task events: the task's new status must be one of these." })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TASK_STATUSES.length)
  @IsIn(TASK_STATUSES, { each: true })
  status?: string[] | null;

  @ApiPropertyOptional({ format: 'uuid', description: 'For `plugin`: an app account of the workspace, through Otterflo Cloud.' })
  @IsOptional()
  @IsUUID('all')
  accountId?: string;

  @ApiPropertyOptional({ enum: PLUGIN_EVENTS, description: "For `plugin`: what happens in the account (contracts/routines.md, \"Plugin\")." })
  @IsOptional()
  @IsIn(PLUGIN_EVENTS)
  event?: string;

  @ApiPropertyOptional({ type: () => PluginConditionDto, isArray: true, description: 'For `plugin`: at most 5, all must hold. Otterflo reads the item, as the owner, to check them.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => PluginConditionDto)
  conditions?: PluginConditionDto[];
}

export class PluginConditionDto {
  @ApiProperty({ enum: CONDITION_FIELDS })
  @IsIn(CONDITION_FIELDS)
  field: string;

  @ApiProperty({ enum: CONDITION_OPS })
  @IsIn(CONDITION_OPS)
  op: string;

  @ApiProperty({ type: String, isArray: true, example: ['pricing', 'quote'], description: '1 to 20; none for `has_file`.' })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 200, { each: true })
  values: string[];
}

export class RoutineLimitsInputDto {
  @ApiPropertyOptional({ minimum: 1, maximum: LIMITS.maxLanesAtOnce, default: LIMITS.defaultLanesAtOnce, description: 'Lane runs going at once, at most (contracts/routines.md, "Lanes").' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(LIMITS.maxLanesAtOnce)
  maxLanesAtOnce?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: LIMITS.maxRunsPerDay, default: LIMITS.defaultRunsPerDay })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(LIMITS.maxRunsPerDay)
  maxRunsPerDay?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: LIMITS.maxHelpers,
    default: 0,
    description:
      "Agents each of its runs may start, at most the workspace's `helpers.routines.maxPerLead` (contracts/routines.md, \"Agents its runs start\"). 0 turns them off.",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(LIMITS.maxHelpers)
  maxHelpers?: number;
}

export class CreateRoutineDto {
  @ApiProperty({ example: 'Weekly report' })
  @Trim()
  @IsString()
  @Length(1, LIMITS.name)
  @Matches(ONE_LINE, { message: 'name is one line' })
  name: string;

  @ApiPropertyOptional({ maxLength: LIMITS.description })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(LIMITS.description)
  description?: string;

  @ApiProperty({ type: RoutineFolderInputDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => RoutineFolderInputDto)
  folder: RoutineFolderInputDto;

  @ApiPropertyOptional({ type: RoutineAgentInputDto, description: "Default: the workspace's default agent and model, saved as they are now." })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoutineAgentInputDto)
  agent?: RoutineAgentInputDto;

  @ApiPropertyOptional({ enum: RUN_MODES, default: 'auto', description: 'Default Auto, lowered to the workspace\'s highest mode.' })
  @IsOptional()
  @IsIn(RUN_MODES)
  mode?: RunMode;

  @ApiPropertyOptional({
    default: false,
    description:
      'Plan first (contracts/agent-runs.md, "Plan first"): each run researches without changing anything and proposes a plan; it works in `mode` once its person approves the plan. ' +
      'Nobody answering within the approval timeout leaves the plan as the run\'s answer, with nothing changed.',
  })
  @IsOptional()
  @IsBoolean()
  planFirst?: boolean;

  @ApiPropertyOptional({ type: RoutineBudgetInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoutineBudgetInputDto)
  budget?: RoutineBudgetInputDto;

  @ApiProperty({ example: 'Summarize what changed in the folder this week, in five bullet points.' })
  @IsString()
  @Length(1, LIMITS.instruction)
  instruction: string;

  @ApiPropertyOptional({ type: RoutineActionInputDto, description: 'Default `{ kind: "chat" }`.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoutineActionInputDto)
  action?: RoutineActionInputDto;

  @ApiProperty({ type: RoutineTriggerInputDto, isArray: true, minItems: 1, maxItems: LIMITS.triggers })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LIMITS.triggers)
  @ValidateNested({ each: true })
  @Type(() => RoutineTriggerInputDto)
  triggers: RoutineTriggerInputDto[];

  @ApiPropertyOptional({ type: RoutineLimitsInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoutineLimitsInputDto)
  limits?: RoutineLimitsInputDto;

  @ApiPropertyOptional({ type: RoutineLaneInputDto, isArray: true, maxItems: LIMITS.lanes, description: 'One run per lane at each firing, each in its own team folder (contracts/routines.md, "Lanes").' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LIMITS.lanes)
  @ValidateNested({ each: true })
  @Type(() => RoutineLaneInputDto)
  lanes?: RoutineLaneInputDto[];

  @ApiPropertyOptional({ type: RoutineKeeperInputDto, nullable: true, description: 'Who keeps what it makes, by when, and the backup (contracts/routines.md, "Keeper").' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => RoutineKeeperInputDto)
  keeper?: RoutineKeeperInputDto | null;
}

export class UpdateRoutineDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, LIMITS.name)
  @Matches(ONE_LINE, { message: 'name is one line' })
  name?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Trim()
  @IsString()
  @MaxLength(LIMITS.description)
  description?: string | null;

  @ApiPropertyOptional({ type: RoutineFolderInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoutineFolderInputDto)
  folder?: RoutineFolderInputDto;

  @ApiPropertyOptional({ type: RoutineAgentInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoutineAgentInputDto)
  agent?: RoutineAgentInputDto;

  @ApiPropertyOptional({ enum: RUN_MODES })
  @IsOptional()
  @IsIn(RUN_MODES)
  mode?: RunMode;

  @ApiPropertyOptional({ description: 'Plan first for its runs (contracts/agent-runs.md, "Plan first").' })
  @IsOptional()
  @IsBoolean()
  planFirst?: boolean;

  @ApiPropertyOptional({ type: RoutineBudgetInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoutineBudgetInputDto)
  budget?: RoutineBudgetInputDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(1, LIMITS.instruction)
  instruction?: string;

  @ApiPropertyOptional({ type: RoutineActionInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoutineActionInputDto)
  action?: RoutineActionInputDto;

  @ApiPropertyOptional({ type: RoutineTriggerInputDto, isArray: true, description: 'Replaces the triggers.' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LIMITS.triggers)
  @ValidateNested({ each: true })
  @Type(() => RoutineTriggerInputDto)
  triggers?: RoutineTriggerInputDto[];

  @ApiPropertyOptional({ type: RoutineLimitsInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoutineLimitsInputDto)
  limits?: RoutineLimitsInputDto;

  @ApiPropertyOptional({ type: RoutineLaneInputDto, isArray: true, maxItems: LIMITS.lanes, description: 'One run per lane at each firing, each in its own team folder (contracts/routines.md, "Lanes").' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LIMITS.lanes)
  @ValidateNested({ each: true })
  @Type(() => RoutineLaneInputDto)
  lanes?: RoutineLaneInputDto[];

  @ApiPropertyOptional({ type: RoutineKeeperInputDto, nullable: true, description: 'Who keeps what it makes, by when, and the backup (contracts/routines.md, "Keeper").' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => RoutineKeeperInputDto)
  keeper?: RoutineKeeperInputDto | null;
}

export class ListRoutinesQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: "Only this team folder's (its projects' included)." })
  @IsOptional()
  @IsUUID('all')
  teamId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: "Only this project folder's." })
  @IsOptional()
  @IsUUID('all')
  projectId?: string;
}

export class ListFiringsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ format: 'uuid', description: 'A firing id: the page before it.' })
  @IsOptional()
  @IsUUID('all')
  before?: string;
}

const NOTICE_FILTERS = ['open', 'handled', 'all'] as const;

export class ListRoutineNoticesQueryDto {
  @ApiPropertyOptional({ enum: NOTICE_FILTERS, default: 'all' })
  @IsOptional()
  @IsIn(NOTICE_FILTERS)
  status?: (typeof NOTICE_FILTERS)[number];

  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'Only items created (handled ones: marked done) at or after it.' })
  @IsOptional()
  @IsISO8601()
  since?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class MarkRoutineNoticesDoneDto {
  @ApiPropertyOptional({ type: String, isArray: true, format: 'uuid', maxItems: 200 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  noticeIds?: string[];

  @ApiPropertyOptional({ description: 'Every item still open.' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

// --- responses ----------------------------------------------------------------------------------

export class RoutineFolderDto {
  @ApiProperty({ format: 'uuid' })
  teamId: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiProperty({ example: 'Spring launch' })
  name: string;

  @ApiProperty({ example: '/Marketing/Projects/Spring launch' })
  path: string;
}

class RoutineModelDto {
  @ApiProperty({ example: 'anthropic' })
  provider: string;

  @ApiProperty({ example: 'claude-sonnet-5-5' })
  id: string;
}

export class RoutineAgentDto {
  @ApiProperty({ example: 'otterflo' })
  id: string;

  @ApiProperty({ example: 'Otterflo' })
  name: string;

  @ApiProperty({ type: RoutineModelDto })
  model: RoutineModelDto;

  @ApiProperty({ enum: EFFORTS, nullable: true, description: "The effort its runs start at; null: its owner's default, else the workspace's." })
  effort: Effort | null;

  @ApiProperty({ type: String, nullable: true, description: 'A remote runner its runs go to, `runner:<id>`, or null.' })
  where: string | null;
}

export class RoutineBudgetDto {
  @ApiProperty({ type: Number, nullable: true })
  maxCostCents: number | null;

  @ApiProperty({ type: Number, nullable: true })
  maxMinutes: number | null;
}

export class RoutineActionDto {
  @ApiProperty({ enum: ACTION_KINDS })
  kind: 'chat' | 'task';

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'For `chat`: the chat it posts in. Null when you cannot open that chat.' })
  chatId?: string | null;

  @ApiPropertyOptional({ description: 'For `task`.' })
  title?: string;

  @ApiPropertyOptional({ description: 'For `task`.' })
  description?: string;

  @ApiPropertyOptional({ enum: TASK_STATUSES, description: 'For `task`.' })
  status?: string;
}

export class RoutineTriggerDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ enum: TRIGGER_KINDS })
  kind: TriggerKind;

  @ApiPropertyOptional({ example: '0 9 * * 1' })
  cron?: string;

  @ApiPropertyOptional({ example: 'Europe/London' })
  timeZone?: string;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  nextAt?: string | null;

  @ApiPropertyOptional({ enum: EVENT_KINDS, isArray: true })
  on?: string[];

  @ApiPropertyOptional({ type: String, nullable: true })
  path?: string | null;

  @ApiPropertyOptional({ enum: TASK_STATUSES, isArray: true, nullable: true })
  status?: string[] | null;

  @ApiPropertyOptional({ example: 'ofh_…' })
  hookId?: string;

  @ApiPropertyOptional({ example: 'https://api.example.com/v1/hooks/ofh_…' })
  url?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'For `plugin`.' })
  accountId?: string;

  @ApiPropertyOptional({ type: () => PluginTriggerAccountRefDto, nullable: true, description: 'For `plugin`: the account, as it is now; null when it was removed.' })
  account?: PluginTriggerAccountRefDto | null;

  @ApiPropertyOptional({ enum: PLUGIN_EVENTS })
  event?: string;

  @ApiPropertyOptional({ type: () => PluginConditionDto, isArray: true })
  conditions?: PluginConditionDto[];
}

export class PluginTriggerAccountRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'sales@acme.example' })
  handle: string;

  @ApiProperty({ example: 'imap' })
  provider: string;

  @ApiProperty({ example: 'Email (IMAP)' })
  providerName: string;

  @ApiProperty({ example: 'connected', description: '`connected`, `needs_reconnect` or `disconnected`.' })
  status: string;
}

export class RoutineLimitsDto {
  @ApiProperty({ example: 3 })
  maxLanesAtOnce: number;

  @ApiProperty({ example: 24 })
  maxRunsPerDay: number;

  @ApiProperty({ example: 0, description: 'Agents each of its runs may start; 0: none (contracts/routines.md, "Agents its runs start").' })
  maxHelpers: number;
}

export class LastFiringDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: FIRING_KINDS })
  kind: FiringKind;

  @ApiProperty({ enum: FIRING_STATUSES })
  status: FiringStatus;

  @ApiProperty({ enum: SKIP_REASONS, nullable: true })
  reason: SkipReason | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: "Skipped for now: it waits for the routine's chat, until then (see a firing's)." })
  retryUntil: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at: Date;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  runId: string | null;
}

export class FiringRunDto {
  @ApiProperty({ format: 'uuid', description: 'For a run that was moved to another place, the one that carries it on there.' })
  id: string;

  @ApiProperty({ enum: RUN_STATUSES })
  status: string;

  @ApiProperty({ type: String, nullable: true, example: 'PRD-12', description: 'The task it works on, for people who can open it.' })
  taskId: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When a runner took it. Null while it waits.' })
  startedAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Null while it goes.' })
  finishedAt: Date | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      "What it cost, its subagents' runs included. Null while it goes, for people who can't open it (the routine's owner, and owners and admins, see it anyway), and when its model has no price.",
  })
  costCents: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Stopped: the run reached its spending limit of $5.00.',
    description: 'Why it failed, or which of its limits stopped it: the first line, at most 120 characters. For people who can read it, as `wrote.line`.',
  })
  error: string | null;

  @ApiProperty({ description: 'The caller can open it and read what it did. When false, `error` and `wrote.line` are null for that reason alone.' })
  canRead: boolean;
}

export class RunSentDto {
  @ApiProperty({ example: 'slack' })
  provider: string;

  @ApiProperty({ example: 'acme.slack.example', description: "The account's handle." })
  handle: string;

  @ApiProperty({ example: 'Posted to Slack', description: 'The words of the actions log: what it did, never what it sent.' })
  summary: string;
}

export class RunWroteDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '12 new bugs this week, 3 of them urgent.',
    description: "The first line of what the agent said last, without Markdown's marks, at most 120 characters. Null when it said nothing, and for people who can't read the run.",
  })
  line: string | null;

  @ApiProperty({ type: Number, nullable: true, description: 'How many files it changed that the caller can open now. Null: it changed some, but how many isn’t known.' })
  files: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Lines added in those files; null when no line was counted.' })
  added: number | null;

  @ApiProperty({ type: Number, nullable: true })
  removed: number | null;

  @ApiProperty({
    type: RunSentDto,
    isArray: true,
    description: 'The last changes it made through connected accounts, at most three, oldest first: for the person it works for, and for people who see the account. Kept 90 days.',
  })
  sent: RunSentDto[];
}

export class LastRunDto {
  @ApiProperty({ format: 'uuid' })
  firingId: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'When it fired.' })
  at: Date;

  @ApiProperty({ enum: RUN_STATUSES, description: "The run's status. With lanes, the worst of its lanes'." })
  status: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Null while it goes. With lanes, when the last one ended.' })
  finishedAt: Date | null;

  @ApiProperty({ type: FiringRunDto, nullable: true, description: 'Null with lanes.' })
  run: FiringRunDto | null;

  @ApiProperty({ type: RunWroteDto, nullable: true, description: 'Null while it goes, and with lanes.' })
  wrote: RunWroteDto | null;
}

export class RoutineMonthDto {
  @ApiProperty({ example: 21, description: "Runs its firings started since the month began (UTC), without its subagents'. One that was moved to another place counts once." })
  runs: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 312.4,
    description:
      "What they cost, its subagents' runs included; one that still goes counts with what it was charged so far. For its owner, the workspace's owners and admins, and people who can open every one of those runs; null for anyone else, and when one has no price.",
  })
  costCents: number | null;
}

export class RoutineDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ example: 'Weekly report' })
  name: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: RoutineFolderDto })
  folder: RoutineFolderDto;

  @ApiProperty({ type: PersonRefDto, description: 'The person it acts for.' })
  owner: PersonRefDto;

  @ApiProperty({ type: RoutineAgentDto })
  agent: RoutineAgentDto;

  @ApiProperty({ enum: RUN_MODES })
  mode: RunMode;

  @ApiProperty({ description: 'Its runs plan first (contracts/agent-runs.md, "Plan first"), then work in `mode` once a plan is approved.' })
  planFirst: boolean;

  @ApiProperty({ type: RoutineBudgetDto })
  budget: RoutineBudgetDto;

  @ApiProperty()
  instruction: string;

  @ApiProperty({ type: RoutineActionDto })
  action: RoutineActionDto;

  @ApiProperty({ type: RoutineTriggerDto, isArray: true })
  triggers: RoutineTriggerDto[];

  @ApiProperty({ type: RoutineLimitsDto })
  limits: RoutineLimitsDto;

  @ApiProperty({ type: RoutineLaneDto, isArray: true, description: '`[]` for a routine without lanes.' })
  lanes: RoutineLaneDto[];

  @ApiProperty({ type: RoutineKeeperDto, nullable: true })
  keeper: RoutineKeeperDto | null;

  @ApiProperty({ type: CombinedIntoDto, nullable: true, description: 'The routine with lanes this copy was combined into.' })
  combinedInto: CombinedIntoDto | null;

  @ApiProperty({ enum: ROUTINE_STATES })
  state: RoutineState;

  @ApiProperty({ enum: PAUSED_REASONS, nullable: true })
  pausedReason: PausedReason | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pausedAt: Date | null;

  @ApiProperty({ type: PersonRefDto, nullable: true })
  pausedBy: PersonRefDto | null;

  @ApiProperty({ example: 3 })
  runsToday: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  nextRunAt: Date | null;

  @ApiProperty({ type: LastFiringDto, nullable: true })
  lastFiring: LastFiringDto | null;

  @ApiProperty({ type: LastRunDto, nullable: true, description: 'Its newest firing that started a run, and how that went. `lastFiring` may be one that was skipped.' })
  lastRun: LastRunDto | null;

  @ApiProperty({ type: RoutineMonthDto, nullable: true, description: 'This month so far. Only where one routine is asked for; null in a list.' })
  month: RoutineMonthDto | null;

  @ApiProperty({ description: 'The caller is its owner, so they may change it.' })
  canEdit: boolean;

  @ApiProperty({ description: 'The caller may pause, resume and delete it.' })
  canManage: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When someone last changed, paused or resumed it: its newest version the caller may see (contracts/routines.md, "Changes"). Null before the first. `updatedAt` moves with every run.',
  })
  changedAt: Date | null;

  @ApiPropertyOptional({ description: 'Only when a webhook was added, or its secret rotated (a take-over): shown once.' })
  webhookSecret?: string;
}

export class WebhookSecretDto {
  @ApiProperty({ example: 'ofh_…' })
  hookId: string;

  @ApiProperty({ example: 'https://api.example.com/v1/hooks/ofh_…' })
  url: string;

  @ApiProperty({ example: 'ofwh_…', description: 'Shown once.' })
  secret: string;
}

class FiringTriggerDto {
  @ApiProperty({ type: String, nullable: true })
  id: string | null;

  @ApiProperty({ enum: FIRING_KINDS })
  kind: FiringKind;
}

class FiringPayloadDto {
  @ApiProperty({ type: String, nullable: true })
  contentType: string | null;

  @ApiProperty()
  bytes: number;

  @ApiProperty()
  truncated: boolean;

  @ApiProperty()
  text: string;
}

export class FiringDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  routineId: string;

  @ApiProperty({ type: FiringTriggerDto })
  trigger: FiringTriggerDto;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledFor: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  receivedAt: Date;

  @ApiProperty({ enum: FIRING_STATUSES })
  status: FiringStatus;

  @ApiProperty({ enum: SKIP_REASONS, nullable: true })
  reason: SkipReason | null;

  @ApiProperty({ type: String, nullable: true })
  error: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      "Skipped for now: someone else's run is going in the routine's chat. It starts by itself once the chat is free, until then. " +
      'Null for every other firing, and once it started, its time is over, a newer start took its place or the routine was paused.',
  })
  retryUntil: Date | null;

  @ApiProperty({ type: FiringRunDto, nullable: true })
  run: FiringRunDto | null;

  @ApiProperty({ type: RunWroteDto, nullable: true, description: 'What its run came to. Null without a run, while it goes, and with lanes.' })
  wrote: RunWroteDto | null;

  @ApiProperty({
    example: '3 changes in /Marketing',
    description:
      "What fired it, in a line. For someone who can't open the folder the routine was in then, only the trigger's kind (\"Changes\"), and `error`, `changes`, `total`, `github` and `plugin` are null.",
  })
  summary: string;

  @ApiProperty({ type: Object, isArray: true, nullable: true })
  changes: unknown[] | null;

  @ApiProperty({ type: Number, nullable: true })
  total: number | null;

  @ApiProperty({ type: FiringPayloadDto, nullable: true, description: 'For a webhook, to the owner only.' })
  payload: FiringPayloadDto | null;

  @ApiProperty({ type: PersonRefDto, nullable: true })
  by: PersonRefDto | null;

  @ApiProperty({
    type: Object,
    nullable: true,
    description: 'For `github`: `{ event, repo, pullRequest: { number, url, branch }, taskId, headSha, check, comment: { author, url } }`.',
  })
  github: Record<string, unknown> | null;

  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      'For `plugin`: `{ events: [{ triggerId, event, account: { id, handle, provider }, resource, at, item, matched, hidden }], total, problem }`. `item` and `matched` to the owner only.',
  })
  plugin: Record<string, unknown> | null;

  @ApiProperty({ type: RoutineResultDto, isArray: true, nullable: true, description: 'One per lane (then `run` is null), or one for a routine with a keeper; null otherwise.' })
  results: RoutineResultDto[] | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class HookAcceptedDto {
  @ApiProperty({ format: 'uuid' })
  firingId: string;

  @ApiProperty({ enum: FIRING_STATUSES })
  status: FiringStatus;

  @ApiProperty({ enum: SKIP_REASONS, nullable: true })
  reason: SkipReason | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', description: "Only when it is skipped for now: it starts by itself once the routine's chat is free, until then." })
  retryUntil?: Date;
}

class NoticeRoutineDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: PersonRefDto })
  owner: PersonRefDto;
}

export class InboxRoutineNoticeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['routine_paused'] })
  kind: 'routine_paused';

  @ApiProperty({ enum: NOTICE_REASONS })
  reason: NoticeReason;

  @ApiProperty()
  message: string;

  @ApiProperty({ type: NoticeRoutineDto })
  routine: NoticeRoutineDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  doneAt: Date | null;
}

export class MarkRoutineNoticesDoneResultDto {
  @ApiProperty({ type: String, isArray: true, format: 'uuid' })
  noticeIds: string[];
}

// --- plugin triggers (contracts/routines.md, "Plugin") ------------------------------------------

const ROUTINE_ACTIONS = ['chat', 'task'] as const;

export class PluginTriggerAccountsQueryDto {
  @ApiProperty({ format: 'uuid', description: "The routine's team folder." })
  @IsUUID('all')
  teamId: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'A project folder inside it.' })
  @IsOptional()
  @IsUUID('all')
  projectId?: string;

  @ApiPropertyOptional({ enum: ROUTINE_ACTIONS, default: 'chat', description: "The routine's action: a task's runs keep to the accounts every member of the team could use." })
  @IsOptional()
  @IsIn(ROUTINE_ACTIONS)
  action?: 'chat' | 'task';
}

class PluginTriggerEventDto {
  @ApiProperty({ enum: PLUGIN_EVENTS })
  event: string;

  @ApiProperty({ example: 'An email arrives' })
  label: string;

  @ApiProperty({ example: 'In the inbox, from anyone' })
  hint: string;
}

export class PluginTriggerAccountDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'imap' })
  provider: string;

  @ApiProperty({ example: 'Email (IMAP)' })
  providerName: string;

  @ApiProperty({ example: 'email', description: "W120's group: `email`, `dev_and_chat`, `files_and_data`, …" })
  group: string;

  @ApiProperty({ example: 'sales@acme.example' })
  handle: string;

  @ApiProperty({ enum: ['you', 'workspace'] })
  owner: 'you' | 'workspace';

  @ApiProperty({ example: 'connected' })
  status: string;

  @ApiProperty({ description: 'A routine of yours in this folder could start on it.' })
  usable: boolean;

  @ApiProperty({ type: String, nullable: true, example: 'Support only · Sales can’t use it' })
  why: string | null;

  @ApiProperty({ example: 'Email (IMAP) · Acme’s · Sales can use it' })
  line: string;

  @ApiProperty({ type: PluginTriggerEventDto, isArray: true })
  events: PluginTriggerEventDto[];
}

class PluginTriggerFolderDto {
  @ApiProperty({ example: 'Sales' })
  name: string;

  @ApiProperty({ example: '/Sales' })
  path: string;
}

export class PluginTriggerAccountsDto {
  @ApiProperty({ type: PluginTriggerFolderDto })
  folder: PluginTriggerFolderDto;

  @ApiProperty({ description: 'This server can use the connect service now (linked, with its plugins service on).' })
  cloud: boolean;

  @ApiProperty({ type: PluginTriggerAccountDto, isArray: true })
  accounts: PluginTriggerAccountDto[];
}

export class PluginPreviewInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all')
  accountId: string;

  @ApiProperty({ enum: PLUGIN_EVENTS })
  @IsIn(PLUGIN_EVENTS)
  event: string;

  @ApiPropertyOptional({ type: PluginConditionDto, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => PluginConditionDto)
  conditions?: PluginConditionDto[];
}

class PluginPreviewItemDto {
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  at: string | null;

  @ApiProperty({ type: String, nullable: true })
  from: string | null;

  @ApiProperty({ type: String, nullable: true })
  subject: string | null;
}

export class PluginPreviewDto {
  @ApiProperty({ description: 'False for kinds of events with no preview yet (all but email).' })
  supported: boolean;

  @ApiPropertyOptional({ example: 7 })
  days?: number;

  @ApiPropertyOptional({ example: 9, description: 'How many items of the last `days` the trigger would have matched.' })
  matches?: number;

  @ApiPropertyOptional({ example: 48, description: 'How many it looked at.' })
  checked?: number;

  @ApiPropertyOptional({ type: PluginPreviewItemDto, isArray: true, description: 'At most 20 that match, newest first: "See them".' })
  items?: PluginPreviewItemDto[];
}
