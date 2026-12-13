import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { RUN_KINDS, RUN_STATUSES, type RunKind, type RunStatus } from '../../runs/lib/run-types.js';
import { PRICEABLE_PROVIDERS } from '../lib/prices.js';
import { BUDGET_SCOPES, type BudgetScope, MAX_BUDGET_CENTS, NOTICE_KINDS, type NoticeKind } from '../lib/spend-types.js';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

class TeamRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Marketing' })
  name: string;
}

class PersonRefDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class MonthQueryDto {
  @ApiPropertyOptional({ example: '2026-11', description: 'A calendar month in UTC. Default: this month.' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'month must be a month such as 2026-11' })
  month?: string;
}

export class SetBudgetDto {
  @ApiProperty({ enum: BUDGET_SCOPES })
  @IsIn(BUDGET_SCOPES)
  scope: BudgetScope;

  @ApiPropertyOptional({ format: 'uuid', description: 'With `team` only.' })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'With `person` only.' })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiProperty({ example: 10_000, minimum: 1, maximum: MAX_BUDGET_CENTS, description: 'US cents a calendar month (UTC).' })
  @IsInt()
  @Min(1)
  @Max(MAX_BUDGET_CENTS)
  limitCents: number;
}

export class BudgetDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: BUDGET_SCOPES })
  scope: BudgetScope;

  @ApiProperty({ type: TeamRefDto, nullable: true })
  team: TeamRefDto | null;

  @ApiProperty({ type: PersonRefDto, nullable: true })
  person: PersonRefDto | null;

  @ApiProperty({ example: 'Marketing', description: "How messages name it: the workspace's, team's or person's name." })
  name: string;

  @ApiProperty({ example: 10_000, description: 'The monthly limit as set.' })
  limitCents: number;

  @ApiProperty({ example: 0, description: "Raise the budget's additions for `month`: the month's limit is limitCents plus this." })
  raisedCents: number;

  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty({ example: 8_123.5, description: 'Spent in the month, as far as the runners have reported (hundredths of a cent).' })
  spentCents: number;

  @ApiProperty({ example: 200, description: 'Borrowed by runs going now, and not spent yet.' })
  heldCents: number;

  @ApiProperty({ example: 81, description: "spentCents over the month's limit (limitCents plus raisedCents), rounded down." })
  percent: number;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;

  @ApiProperty({ type: PersonRefDto, nullable: true })
  updatedBy: PersonRefDto | null;
}

export class BudgetsDto {
  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty({ type: BudgetDto, isArray: true })
  budgets: BudgetDto[];
}

export class SetModelPriceDto {
  @ApiProperty({ enum: PRICEABLE_PROVIDERS })
  @IsIn(PRICEABLE_PROVIDERS)
  provider: (typeof PRICEABLE_PROVIDERS)[number];

  @ApiProperty({ example: 'llama3.3:70b' })
  @IsString()
  @MaxLength(200)
  @Matches(/^\S+$/, { message: 'model must be a model id, without spaces' })
  model: string;

  @ApiProperty({ example: 0.6, description: 'US dollars per million input tokens.' })
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(1000)
  inputUsdPerMTok: number;

  @ApiProperty({ example: 2.4, description: 'US dollars per million output tokens.' })
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(1000)
  outputUsdPerMTok: number;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 0.06, description: 'Per million cached input tokens. Null: the input price.' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(1000)
  cachedInputUsdPerMTok?: number | null;
}

export class ModelPriceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'openai-compatible' })
  provider: string;

  @ApiProperty({ example: 'llama3.3:70b' })
  model: string;

  @ApiProperty({ example: 0.6 })
  inputUsdPerMTok: number;

  @ApiProperty({ example: 2.4 })
  outputUsdPerMTok: number;

  @ApiProperty({ type: Number, nullable: true })
  cachedInputUsdPerMTok: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;

  @ApiProperty({ type: PersonRefDto, nullable: true })
  updatedBy: PersonRefDto | null;
}

class AgentRefDto {
  @ApiProperty({ example: 'otterflo' })
  id: string;

  @ApiProperty({ example: 'Otterflo' })
  name: string;
}

class ModelRefDto {
  @ApiProperty({ example: 'anthropic' })
  provider: string;

  @ApiProperty({ example: 'claude-sonnet-5-5' })
  id: string;
}

class UsageTotalsDto {
  @ApiProperty({ description: 'Spent, settled or reported so far (hundredths of a cent).' })
  costCents: number;

  @ApiProperty({ description: 'Borrowed by runs going now, and not spent yet.' })
  heldCents: number;

  @ApiProperty()
  inputTokens: number;

  @ApiProperty()
  outputTokens: number;

  @ApiProperty()
  runs: number;

  @ApiProperty({ description: 'Runs whose model had no price: their money is unknown, and they add 0 to costCents.' })
  unpricedRuns: number;

  @ApiPropertyOptional({ description: "Seconds of Otterflo's standard sandbox the month used: only where the server counts sandbox time (contracts/run-locations.md)." })
  sandboxSeconds?: number;
}

export class UsageGroupDto {
  @ApiPropertyOptional({ type: TeamRefDto, nullable: true, description: 'In byTeam. Null for runs that charge no team (chat runs).' })
  team?: TeamRefDto | null;

  @ApiPropertyOptional({ type: PersonRefDto, description: 'In byPerson.' })
  person?: PersonRefDto;

  @ApiPropertyOptional({ type: AgentRefDto, description: 'In byAgent.' })
  agent?: AgentRefDto;

  @ApiPropertyOptional({ type: ModelRefDto, description: 'In byModel.' })
  model?: ModelRefDto;

  @ApiProperty()
  costCents: number;

  @ApiProperty()
  inputTokens: number;

  @ApiProperty()
  outputTokens: number;

  @ApiProperty()
  runs: number;

  @ApiPropertyOptional({ description: "Seconds of Otterflo's standard sandbox: only where the server counts sandbox time." })
  sandboxSeconds?: number;
}

export class UsageRunDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty({ enum: RUN_KINDS })
  kind: RunKind;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "Null for someone else's chat run (contentHidden)." })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'MKT-12' })
  taskId: string | null;

  @ApiProperty({ type: AgentRefDto })
  agent: AgentRefDto;

  @ApiProperty({ type: ModelRefDto })
  model: ModelRefDto;

  @ApiProperty({ type: PersonRefDto })
  person: PersonRefDto;

  @ApiProperty({ type: TeamRefDto, nullable: true })
  team: TeamRefDto | null;

  @ApiProperty({ enum: RUN_STATUSES })
  status: RunStatus;

  @ApiProperty()
  costCents: number;

  @ApiProperty()
  inputTokens: number;

  @ApiProperty()
  outputTokens: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ description: "Someone else's chat run: an owner or admin sees what it cost, not its chat." })
  contentHidden: boolean;

  @ApiProperty({
    example: 3,
    description: 'How many runs its tree started: the agents it started, their retries and follow-ups, and theirs (contracts/agent-swarms.md). 0 for a run that started none.',
  })
  helpers: number;

  @ApiProperty({ example: 412.5, description: 'What the run and every run its tree started cost, whatever month each started in. Its `costCents` when it started none.' })
  treeCostCents: number;
}

export class UsageDto {
  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiPropertyOptional({
    type: Object,
    description: 'Only while the deployment includes models: `{ allowanceCents, spentCents, heldCents }`, the workspace\'s included allowance for the month (contracts/spend.md, "Included AI").',
  })
  included?: { allowanceCents: number; spentCents: number; heldCents: number };

  @ApiPropertyOptional({
    type: Object,
    description:
      "Only where the server counts Otterflo's sandbox time: `{ includedSeconds, usedSeconds, overageSeconds }` for the month (contracts/run-locations.md, \"What people see\"). `includedSeconds` is null until billing says.",
  })
  sandbox?: { includedSeconds: number | null; usedSeconds: number; overageSeconds: number };

  @ApiProperty({ enum: ['workspace', 'own'], description: '`own`: a member sees only their own runs.' })
  scope: 'workspace' | 'own';

  @ApiProperty({ type: UsageTotalsDto })
  totals: UsageTotalsDto;

  @ApiProperty({ type: UsageGroupDto, isArray: true })
  byTeam: UsageGroupDto[];

  @ApiProperty({ type: UsageGroupDto, isArray: true })
  byPerson: UsageGroupDto[];

  @ApiProperty({ type: UsageGroupDto, isArray: true })
  byAgent: UsageGroupDto[];

  @ApiProperty({ type: UsageGroupDto, isArray: true })
  byModel: UsageGroupDto[];

  @ApiProperty({ type: UsageRunDto, isArray: true, description: 'The 10 runs that cost most.' })
  topRuns: UsageRunDto[];

  @ApiProperty({
    type: Object,
    description:
      'Search answers in the month, with the same scope: `{ count, costCents, heldCents, inputTokens, outputTokens }`. Their cost is in `totals.costCents` and their person\'s `byPerson` row, never in runs\' counts (contracts/spend.md, "Search answers").',
  })
  answers: { count: number; costCents: number; heldCents: number; inputTokens: number; outputTokens: number };

  @ApiPropertyOptional({
    type: Object,
    description:
      'Memory\'s extraction calls in the month, with the same scope: `{ count, costCents, heldCents, inputTokens, outputTokens }`. Their cost is in `totals.costCents` and their person\'s `byPerson` row, never in runs\' counts (contracts/memory.md, "Cost").',
  })
  memory?: { count: number; costCents: number; heldCents: number; inputTokens: number; outputTokens: number };

  @ApiPropertyOptional({
    type: Object,
    description:
      'Images agents made in the month (generate_image), with the same scope: `{ count, costCents, heldCents, inputTokens, outputTokens }`, `outputTokens` counting the images\' own tokens. Their cost is in `totals.costCents` and their person\'s `byPerson` row, never in runs\' counts (contracts/spend.md, "Images").',
  })
  images?: { count: number; costCents: number; heldCents: number; inputTokens: number; outputTokens: number };

  @ApiPropertyOptional({
    type: Object,
    description:
      'Recordings transcribed for dictation in the month, with the same scope: `{ count, costCents, heldCents, inputTokens, outputTokens, seconds }`, `seconds` the audio\'s length (transcription is priced by it; the tokens are 0). Their cost is in `totals.costCents` and their person\'s `byPerson` row, never in runs\' counts (contracts/spend.md, "Dictation").',
  })
  dictation?: { count: number; costCents: number; heldCents: number; inputTokens: number; outputTokens: number; seconds: number };
}

export const NOTICE_FILTERS = ['open', 'handled', 'all'] as const;

export class ListBudgetNoticesQueryDto {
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

export class MarkBudgetNoticesDoneDto {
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

export class MarkBudgetNoticesDoneResultDto {
  @ApiProperty({ type: String, isArray: true, format: 'uuid' })
  noticeIds: string[];
}

class NoticeBudgetDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: BUDGET_SCOPES })
  scope: BudgetScope;

  @ApiProperty({ example: 'Marketing' })
  name: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  teamId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  userId: string | null;
}

export class InboxBudgetNoticeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: NOTICE_KINDS, description: '`budget_warning` at 80%, `budget_spent` at 100% or when the budget refused a run or a slice.' })
  kind: NoticeKind;

  @ApiProperty({ type: NoticeBudgetDto })
  budget: NoticeBudgetDto;

  @ApiProperty({ example: '2026-11' })
  month: string;

  @ApiProperty({ example: 10_000 })
  limitCents: number;

  @ApiProperty({ example: 8_000, description: 'What was spent when the item came.' })
  spentCents: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the caller marked it done.' })
  doneAt: Date | null;
}

/** `POST /v1/workspaces/:id/budgets/:budgetId/raise`: Raise the budget for this month. */
export class RaiseBudgetDto {
  @ApiProperty({ example: 10_000, minimum: 1, maximum: MAX_BUDGET_CENTS, description: "US cents added to this month's limit." })
  @IsInt()
  @Min(1)
  @Max(MAX_BUDGET_CENTS)
  amountCents: number;
}

/** `POST /internal/runs/:runId/spend/borrow`, from the runner. */
export class BorrowSpendDto {
  @IsNumber()
  @Min(0)
  @Max(1e9)
  spentCents: number;

  @IsNumber()
  @Min(0)
  @Max(1e9)
  minCents: number;

  @IsNumber()
  @Min(0)
  @Max(1e9)
  wantCents: number;
}

/** `POST /internal/runs/:runId/spend/release`, from the runner: gives back what an idle run holds (contracts/spend.md, "Giving back"). */
export class ReleaseSpendDto {
  @IsNumber()
  @Min(0)
  @Max(1e9)
  spentCents: number;

  @IsNumber()
  @Min(0)
  @Max(1e9)
  keepCents: number;
}
