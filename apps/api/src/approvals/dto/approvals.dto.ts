import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PersonRefDto } from '../../runs/dto/runs.dto.js';
import { APPROVAL_DECISIONS, APPROVAL_STATUSES, type ApprovalDecision, type ApprovalStatus } from '../entities/approval.entity.js';
import { type CardOutcome, OUTCOME_STATES, type OutcomeState } from '../lib/card-outcomes.js';
import { PLAN_ANSWERS, type PlanAnswer } from '../lib/plan-cards.js';
import { PERMISSION_MODES, type PermissionMode, RUN_MODES, type RunMode } from '../../runs/lib/run-types.js';
import { RAISE_KINDS, type RaiseKind } from '../../routines/lib/routine-raises.js';

export class DecideApprovalDto {
  @ApiProperty({ enum: APPROVAL_DECISIONS, description: '`always_allow` also allows this tool for the caller from now on, in this workspace. On a write to an app account it counts as `allow_once`.' })
  @IsIn(APPROVAL_DECISIONS)
  decision: ApprovalDecision;

  @ApiPropertyOptional({ maxLength: 2000, example: 'Not this file. Use the Q4 one.', description: "With `deny`, it goes back to the agent as the reason." })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'object', nullable: true, additionalProperties: true },
    description:
      'A write to an app account only (contracts/plugins.md, "Approval cards for writes"): the edited calls, in order, one per item of the card; ' +
      '`null` drops one. A file the card left out goes back as it is (`{ leftOut }`). Checked against the API before anything runs.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  inputs?: Array<Record<string, unknown> | null>;

  @ApiPropertyOptional({
    description:
      'A plan card only (contracts/agent-runs.md, "Plan first"), with `deny`: Cancel, which ends the run. `deny` without it is Change plan, and needs `message`: ' +
      'what to change. `allow_once` (or `always_allow`, which counts as once) approves the plan.',
  })
  @IsOptional()
  @IsBoolean()
  cancel?: boolean;
}

/** A plan-first run's plan, on its card (contracts/agent-runs.md, "Plan first"). */
export class ApprovalPlanDto {
  @ApiProperty({ example: 'Move the pricing FAQ into its own page and link it from the pricing table.' })
  summary: string;

  @ApiProperty({ type: [String], example: ['Read /Marketing/pricing.md', 'Write /Marketing/pricing-faq.md', 'Link it from the pricing table'] })
  steps: string[];

  @ApiProperty({ type: String, nullable: true, description: 'More about the plan, in Markdown, or null.' })
  details: string | null;

  @ApiProperty({ enum: RUN_MODES, description: 'The mode the run works in once the plan is approved.' })
  mode: RunMode;

  @ApiProperty({ enum: PERMISSION_MODES, nullable: true, description: '`ask`: once the plan is approved, the run still asks before each change (contracts/agent-runs.md, "Ask"). Null: `mode` alone.' })
  permissionMode: PermissionMode | null;

  @ApiProperty({ enum: PLAN_ANSWERS, nullable: true, description: 'How the person answered, once they did.' })
  answer: PlanAnswer | null;
}

class ApprovalRunDto {
  @ApiProperty({ enum: ['chat', 'task'] })
  kind: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'MKT-12' })
  taskId: string | null;

  @ApiProperty({ example: { id: 'otterflo', name: 'Otterflo' } })
  agent: { id: string; name: string };

  @ApiProperty({
    enum: PERMISSION_MODES,
    nullable: true,
    description: '`ask`: the run asks before each change (contracts/agent-runs.md, "Ask"), so its cards take Allow once or Deny, never Always allow (400). Null: without it.',
  })
  permissionMode: PermissionMode | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Draft launch emails',
    description:
      "Its chat's or task's title as it is now. Null: the chat has none yet, the task's file is gone, or the caller can't open it any more. " +
      "Left out of a run's events: anyone who may read those may not read this.",
  })
  title?: string | null;
}

/** The lead of a helper's card (contracts/agent-swarms.md, "Approvals"): the Inbox groups a lead's helpers' cards under it. */
export class ApprovalLeadDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The lead run; null for a local agent's helpers." })
  runId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "A local agent's connection that leads, or null." })
  connectionId: string | null;

  @ApiProperty({ example: { id: 'claude-code', name: 'Claude Code' } })
  agent: { id: string; name: string };

  @ApiProperty({ enum: ['chat', 'task', 'local'] })
  kind: 'chat' | 'task' | 'local';

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'DEV-12' })
  taskId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Rebuild the pricing page', description: "The lead's chat or task title as it is now; null when there is none, or the caller can't open it any more." })
  title: string | null;
}

/** A local session's agent (contracts/agents-anywhere.md, "Attribution"): "Claude Code on Alex's Mac". */
class ApprovalAgentDto {
  @ApiProperty({ type: String, nullable: true, example: 'claude-code', description: "The agent registry's id, or null." })
  id: string | null;

  @ApiProperty({ example: 'Claude Code' })
  name: string;

  @ApiProperty({ type: String, nullable: true, example: 'Alex’s Mac' })
  device: string | null;
}

/** What a card would give a routine more of. `title` and `details` say it in words, from what to what. */
class ApprovalRoutineDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Null for a new routine with the name of one there is already.' })
  id: string | null;

  @ApiProperty({ enum: RAISE_KINDS, isArray: true, description: '`plan`: its runs stop planning first. `resume`: another person paused it.' })
  raises: RaiseKind[];
}

/** What became of a write to an app account or a custom plugin (contracts/plugins.md, "What became of it"). */
class ApprovalOutcomeDto implements CardOutcome {
  @ApiProperty({
    enum: OUTCOME_STATES,
    description:
      '`waiting` for its person. `sending`: they said yes, and it is on its way. `sent`: it went out, or was done, whatever the write is. `partly`: some of it was. ' +
      "`failed`: it didn't go out, or nobody can tell (`unsure`). `denied`, `expired`, `canceled`: it never went out.",
  })
  state: OutcomeState;

  @ApiProperty({ type: String, format: 'date-time', description: 'Since when it is so.' })
  at: Date;

  @ApiProperty({
    type: String,
    nullable: true,
    example: "It didn't go out: the account needs to be connected again.",
    description: "Why, as one plain sentence of Otterflo's own: never what the provider answered, an address or an account's name. Null when there is nothing to explain.",
  })
  reason: string | null;

  @ApiPropertyOptional({
    type: Boolean,
    example: true,
    description:
      "Only when nobody can tell whether it went out (`failed`), or whether all of it did (`partly`): its answer never came, so it may have. A page that said it didn't would have it sent twice.",
  })
  unsure?: true;
}

export class ApprovalDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Null for a local session\'s card: `agent` says who asks.' })
  runId: string | null;

  @ApiProperty({ example: 'write_file' })
  tool: string;

  @ApiProperty({ example: 'Save plan.md' })
  title: string;

  @ApiProperty({ example: 'Otterflo wants to save /Marketing/plan.md.' })
  details: string;

  @ApiProperty({ type: 'object', additionalProperties: true, description: 'The tool input, with secrets removed.' })
  input: Record<string, unknown>;

  @ApiProperty({ type: PersonRefDto, description: 'The person the run acts for. Only they can decide.' })
  requestedFor: PersonRefDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({
    enum: APPROVAL_STATUSES,
    description: '`canceled`: the run ended before anyone answered. `expired`: nobody answered a tool call the MCP server held, in time.',
  })
  status: ApprovalStatus;

  @ApiProperty({ enum: APPROVAL_DECISIONS, nullable: true })
  decision: ApprovalDecision | null;

  @ApiProperty({ type: String, nullable: true })
  message: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: Date | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Set when the MCP server holds the agent\'s tool call for this approval: after this, the agent gets an error and the approval expires. ' +
      'Null when the run waits as long as it takes.',
  })
  expiresAt: Date | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description:
      'A write to an app account (contracts/plugins.md, "Approval cards for writes"): `{ account, api, ability, items, inputs, preview, rule, notes, editable, waitsUntil }`, ' +
      'and `waiting: true` once its call stopped being held. `inputs` are its calls as they go out, one per item: `preview` shows the first one, cut to a length. ' +
      'Too big to keep with its files, it has `tooBig: true` and `{ leftOut: <bytes> }` in the place of each: it ends when its call stops being held. ' +
      '`replaces`: the card it took the place of. `replacedBy`, on that one, now `canceled`: this one (contracts/plugins.md, "Changing a card that waits"). ' +
      'Null on every other card.',
  })
  plugin: Record<string, unknown> | null;

  @ApiProperty({ type: ApprovalRunDto, nullable: true, description: 'Where the run came from, for the Inbox. Null for a local session\'s card.' })
  run: ApprovalRunDto | null;

  @ApiProperty({
    type: ApprovalAgentDto,
    nullable: true,
    description: 'A local session\'s card: the connected agent, or the API key\'s client, that asks. Null on a run\'s card.',
  })
  agent: ApprovalAgentDto | null;

  @ApiProperty({
    type: ApprovalLeadDto,
    nullable: true,
    description: "On a helper's card (contracts/agent-swarms.md, \"Approvals\"): the run, or local agent, that started it, so the Inbox groups its cards. Null on every other card.",
  })
  lead: ApprovalLeadDto | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description:
      'A `start_helpers` card (contracts/agent-swarms.md, "Approvals"): what it would start as the API checked it, `{ helpers, estimate, words, pool, privateContext, notes }`. Null on every other card.',
  })
  start: Record<string, unknown> | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description:
      'An `ask_to_merge` card (contracts/agent-swarms.md, "Asking the person: decision cards"): its pull request as the API last read it, ' +
      '`{ repo, number, title, url, state, checks, files, lines, blocked }`. Null on every other card.',
  })
  pullRequest: Record<string, unknown> | null;

  @ApiProperty({
    type: ApprovalPlanDto,
    nullable: true,
    description: 'A plan card (`propose_plan`, contracts/agent-runs.md, "Plan first"): the plan, the mode after approval and the answer. Null on every other card.',
  })
  plan: ApprovalPlanDto | null;

  @ApiProperty({
    type: ApprovalRoutineDto,
    nullable: true,
    description:
      'An agent that would give a routine more (contracts/routines.md, "A routine\'s own rules"): which one, and what of. It asks every time, so Always allow counts as Allow once. ' +
      'Null on every other card.',
  })
  routine: ApprovalRoutineDto | null;

  @ApiPropertyOptional({
    type: ApprovalOutcomeDto,
    nullable: true,
    description:
      'A write to an app account or a custom plugin: what became of it (contracts/plugins.md, "What became of it"). While it is `sending`, read the card again after a second. ' +
      "Null on every other card, and once the call is no longer kept (90 days). Left out of a run's events.",
  })
  outcome?: ApprovalOutcomeDto | null;
}

export class ListApprovalsQuery {
  @ApiPropertyOptional({
    default: 'pending',
    example: 'allowed,denied,expired',
    description: `\`pending\` (the default), \`all\`, or statuses separated by commas: ${APPROVAL_STATUSES.join(', ')}. \`allowed,denied,expired\` lists what the caller handled.`,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  status?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    example: '2026-11-23T00:00:00.000Z',
    description: 'Only approvals answered or ended at or after this time (pending ones: asked then), such as the start of today for Handled today.',
  })
  @IsOptional()
  @IsISO8601()
  since?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
