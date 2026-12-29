import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { CreateMessageDto } from '../../chats/dto/chats.dto.js';
import { StartTaskRunDto } from '../../runs/dto/task-runs.dto.js';
import { PERMISSION_MODES, type PermissionMode, RUN_KINDS, type RunKind } from '../../runs/lib/run-types.js';
import { DECISIONS, type Decision, REQUEST_KINDS, type RequestKind, type RequestStatus, SHOWN_REQUEST_STATUSES } from '../lib/spend-requests.js';
import { BUDGET_SCOPES, type BudgetScope, MAX_BUDGET_CENTS } from '../lib/spend-types.js';

/** A task run that a budget refused: what `POST /v1/tasks/:taskId/runs` was sent, and the task. */
export class AskTaskRunDto extends StartTaskRunDto {
  @ApiProperty({ example: 'MKT-15' })
  @IsString()
  @MaxLength(64)
  taskId: string;
}

/** A chat message whose run a budget refused: what `POST /v1/chats/:chatId/messages` was sent, and the chat. */
export class AskChatRunDto extends CreateMessageDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  chatId: string;
}

/** `POST /v1/workspaces/:id/spend/requests`: exactly one of `task`, `chat` or `runId`. */
export class AskSpendRequestDto {
  @ApiPropertyOptional({ type: AskTaskRunDto, description: 'A task run refused at its start.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => AskTaskRunDto)
  task?: AskTaskRunDto;

  @ApiPropertyOptional({ type: AskChatRunDto, description: 'A chat message whose run was refused at its start. The message is sent once allowed.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => AskChatRunDto)
  chat?: AskChatRunDto;

  @ApiPropertyOptional({ format: 'uuid', description: 'A run of the caller that a budget stopped: allowed, it carries on in a new run.' })
  @IsOptional()
  @IsUUID()
  runId?: string;
}

/** `POST /v1/workspaces/:id/spend/requests/:requestId/decision`. */
export class DecideSpendRequestDto {
  @ApiProperty({
    enum: DECISIONS,
    description:
      "`allow`: Allow this run: its run starts and may go past the budget by up to its person's single-run cap. `raise`: Raise the budget " +
      'for this month by amountCents, then start the run. `deny`: no.',
  })
  @IsIn(DECISIONS)
  decision: Decision;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_BUDGET_CENTS, description: 'With `raise`: US cents added to the budget for this month.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_BUDGET_CENTS)
  amountCents?: number;
}

export const SPEND_REQUEST_FILTERS = ['open', 'handled', 'all'] as const;

export class ListSpendRequestsQueryDto {
  @ApiPropertyOptional({
    enum: SPEND_REQUEST_FILTERS,
    default: 'all',
    description:
      "`open`: requests waiting for the caller's answer, and the caller's own requests not marked done (pending ones included). " +
      '`handled`: requests the caller answered, and their own marked done.',
  })
  @IsOptional()
  @IsIn(SPEND_REQUEST_FILTERS)
  status?: (typeof SPEND_REQUEST_FILTERS)[number];

  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'Only those asked (answered ones: answered; done ones: marked done) at or after it.' })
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

export class MarkSpendRequestsDoneDto {
  @ApiPropertyOptional({ type: String, isArray: true, format: 'uuid', maxItems: 200 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  requestIds?: string[];

  @ApiPropertyOptional({ description: 'Every answered or expired request of the caller still open.' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

export class MarkSpendRequestsDoneResultDto {
  @ApiProperty({ type: String, isArray: true, format: 'uuid' })
  requestIds: string[];
}

class PersonRefDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Casey Carter' })
  name: string;
}

class RequestBudgetDto {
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

  @ApiProperty({ example: '2026-11', description: 'This month: the budget as it stands now.' })
  month: string;

  @ApiProperty({ example: 60_000, description: "This month's limit, raises included." })
  limitCents: number;

  @ApiProperty({ example: 0, description: 'Raises for this month, included in limitCents.' })
  raisedCents: number;

  @ApiProperty({ example: 60_000 })
  spentCents: number;

  @ApiProperty({ example: 0 })
  heldCents: number;
}

class SpenderDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Casey Carter' })
  name: string;

  @ApiProperty({ example: 41_260 })
  spentCents: number;
}

class RequestAgentDto {
  @ApiProperty({ example: 'codex' })
  id: string;

  @ApiProperty({ example: 'Codex' })
  name: string;
}

class RequestModelDto {
  @ApiProperty({ example: 'openai' })
  provider: string;

  @ApiProperty({ example: 'gpt-6.2-sol' })
  id: string;
}

class RequestRunDto {
  @ApiProperty({ enum: REQUEST_KINDS })
  kind: RequestKind;

  @ApiProperty({ type: String, nullable: true, example: 'MKT-15' })
  taskId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "Null for an owner or admin looking at someone else's chat run." })
  chatId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Finish the pricing FAQ',
    description: "The task's title, or the chat's (the asker only). Null for someone else's chat run.",
  })
  title: string | null;

  @ApiProperty({ type: String, nullable: true, example: '/Marketing/Projects/Spring launch', description: "A task run's folder." })
  folder: string | null;

  @ApiProperty({ type: RequestAgentDto })
  agent: RequestAgentDto;

  @ApiProperty({ type: RequestModelDto })
  model: RequestModelDto;

  @ApiProperty({ example: 500 })
  maxCostCents: number;

  @ApiProperty({ example: 30 })
  maxMinutes: number;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'The run a budget stopped, when this carries it on.' })
  stoppedRunId: string | null;

  @ApiProperty({ description: 'The run plans first (contracts/agent-runs.md, "Plan first"): it changes nothing until its person approves its plan.' })
  planFirst: boolean;

  @ApiProperty({ enum: PERMISSION_MODES, nullable: true, description: '`ask`: the run asks its person before every change (contracts/agent-runs.md, "Ask"). Null: without it.' })
  permissionMode: PermissionMode | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Now draft the speaker notes.',
    description:
      "The message a chat request sends once it is allowed, which the new run answers (`Carry on where you stopped.` for a stopped run), or a task run's `note`: its asker's own words, for the asker only. Null for a task run without a note, and for approvers.",
  })
  content: string | null;
}

class RefusedByDto {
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

export class SpendRequestDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: SHOWN_REQUEST_STATUSES })
  status: RequestStatus;

  @ApiProperty({ enum: ['asker', 'approver'], description: '`asker`: the caller asked. `approver`: the caller may answer it (an owner or admin).' })
  role: 'asker' | 'approver';

  @ApiProperty({ type: RequestBudgetDto })
  budget: RequestBudgetDto;

  @ApiProperty({
    type: RefusedByDto,
    isArray: true,
    description: 'Every monthly budget that was spent and charged the run when its person asked, `budget` first: Allow this run lets the run go past each by `allowCents`.',
  })
  budgets: RefusedByDto[];

  @ApiProperty({ example: '2026-11', description: 'The month the budget refused the run in.' })
  month: string;

  @ApiProperty({ type: PersonRefDto })
  askedBy: PersonRefDto;

  @ApiProperty({ type: RequestRunDto })
  run: RequestRunDto;

  @ApiProperty({
    example: 500,
    description: "What Allow this run lets the run go over by: its person's single-run cap now, or what was allowed once it was.",
  })
  allowCents: number;

  @ApiProperty({ type: SpenderDto, isArray: true, description: "Who spent the budget this month, most first (up to 3). Empty for the asker." })
  spenders: SpenderDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: Date;

  @ApiProperty({ type: PersonRefDto, nullable: true })
  decidedBy: PersonRefDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: Date | null;

  @ApiProperty({ type: Number, nullable: true, description: 'What Raise the budget added for the month.' })
  raisedCents: number | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'The run it started.' })
  startedRunId: string | null;

  @ApiProperty({ type: String, nullable: true, description: "Why the run didn't start after the budget was raised." })
  startError: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the asker marked the outcome done.' })
  doneAt: Date | null;
}


/** `GET /v1/workspaces/:id/spend/runs/:runId`: whether a budget stopped the run, and the request to carry it on. */
export class RunSpendStateDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty({ enum: RUN_KINDS })
  kind: RunKind;

  @ApiProperty({ type: RefusedByDto, nullable: true, description: 'The budget that refused one of its slices.' })
  refusedBy: RefusedByDto | null;

  @ApiProperty({ description: 'The caller can ask to carry it on: their run, stopped by a budget that still exists.' })
  requestable: boolean;

  @ApiProperty({ type: SpendRequestDto, nullable: true, description: 'The latest request to carry it on.' })
  request: SpendRequestDto | null;
}
