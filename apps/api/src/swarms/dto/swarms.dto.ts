import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { RUN_MODES, RUN_STATUSES, type RunMode, type RunStatus } from '../../runs/lib/run-types.js';
import {
  COMBINES,
  type Combine,
  HELPER_STATES,
  type HelperState,
  STOPPED_BY_KINDS,
  type StoppedByKind,
} from '../lib/swarm-types.js';
import { HelperScopeDto, HelperSliceDto, LeadRefDto } from './run-swarm-fields.dto.js';

// The swarm routes and the runner's `turn-ended` (contracts/agent-swarms.md, "REST", "Runner
// protocol"), in the contract's shapes.

class AgentRefDto {
  @ApiProperty({ example: 'opencode' })
  id: string;

  @ApiProperty({ example: 'OpenCode' })
  name: string;
}

class ModelRefDto {
  @ApiProperty({ example: 'anthropic' })
  provider: string;

  @ApiProperty({ example: 'claude-sonnet-5-5' })
  id: string;
}

class HelperTaskDto {
  @ApiProperty({ example: 'DEV-13' })
  id: string;

  @ApiProperty({ example: 'Pricing table component' })
  title: string;

  @ApiProperty({ example: '/Engineering/Tasks/DEV-13 Pricing table component.md' })
  path: string;

  @ApiProperty({ example: 'Engineering' })
  team: string;
}

class HelperRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: RUN_STATUSES })
  status: RunStatus;

  @ApiProperty({ example: 1 })
  attempt: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finishedAt: string | null;
}

class PlaceBillingDto {
  @ApiProperty({ enum: ['keys', 'plan'] })
  model: 'keys' | 'plan';

  @ApiProperty({ enum: ['otterflo', 'own'] })
  compute: 'otterflo' | 'own';
}

class HelperPlaceDto {
  @ApiProperty({ example: 'cloud' })
  where: string;

  @ApiProperty({ example: 'Otterflo cloud' })
  name: string;

  @ApiProperty({ type: PlaceBillingDto })
  billing: PlaceBillingDto;
}

class SpentDto {
  @ApiProperty({ example: 41 })
  costCents: number;

  @ApiProperty({ example: 6 })
  minutes: number;
}

class HelperProgressDto {
  @ApiProperty({ example: 14 })
  steps: number;

  @ApiProperty({ type: String, nullable: true, example: 'Edit PricingTable.tsx' })
  lastStep: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastEventAt: string | null;
}

class HelperWaitingForDto {
  @ApiProperty({ enum: ['approval', 'place', 'sign_in', 'slot'] })
  kind: 'approval' | 'place' | 'sign_in' | 'slot';

  @ApiPropertyOptional({ example: 'git_push', description: 'With `approval`: the tool the card asks about.' })
  tool?: string;

  @ApiPropertyOptional({ example: "Alex's MacBook Pro", description: 'With `place`: the place it waits for.' })
  name?: string;

  @ApiPropertyOptional({ example: 'Claude Code', description: 'With `sign_in`: the agent that must be signed in.' })
  agent?: string;
}

class HelperPullRequestDto {
  @ApiProperty() number: number;
  @ApiProperty() state: string;
  @ApiProperty({ type: String, nullable: true, enum: ['passing', 'failing', 'pending'] })
  checks: 'passing' | 'failing' | 'pending' | null;
}

class LinesDto {
  @ApiProperty() added: number;
  @ApiProperty() removed: number;
}

class HelperReviewDto {
  @ApiProperty() files: number;
  @ApiProperty() kept: number;
  @ApiProperty() rewound: number;
  @ApiProperty({ type: LinesDto }) lines: LinesDto;
  @ApiProperty({ type: HelperPullRequestDto, nullable: true }) pullRequest: HelperPullRequestDto | null;
}

/** A helper (contracts/agent-swarms.md, "Helper"). */
export class HelperDto {
  @ApiProperty({ example: 'DEV-13', description: "Its task's ID: the helper's handle, unique in the workspace." })
  helper: string;

  @ApiProperty({ type: HelperTaskDto })
  task: HelperTaskDto;

  @ApiProperty({
    enum: HELPER_STATES,
    description:
      'Screens say: Waiting for a place (`pending`), Starting (`queued`), Working (`working`), Needs you (`needs_person`), ' +
      'Ready for review (`finished`), Failed, Stopped.',
  })
  state: HelperState;

  @ApiProperty({ type: HelperRunDto, nullable: true, description: 'Its newest run; null while it waits for a place.' })
  run: HelperRunDto | null;

  @ApiProperty({ type: AgentRefDto })
  agent: AgentRefDto;

  @ApiProperty({ type: ModelRefDto, nullable: true })
  model: ModelRefDto | null;

  @ApiProperty({ enum: RUN_MODES })
  mode: RunMode;

  @ApiProperty({ type: HelperPlaceDto })
  where: HelperPlaceDto;

  @ApiProperty({ type: HelperScopeDto })
  scope: HelperScopeDto;

  @ApiProperty({ enum: COMBINES })
  combine: Combine;

  @ApiProperty({ type: HelperSliceDto })
  slice: HelperSliceDto;

  @ApiProperty({ type: SpentDto })
  spent: SpentDto;

  @ApiProperty({ type: HelperProgressDto })
  progress: HelperProgressDto;

  @ApiProperty({ type: HelperWaitingForDto, nullable: true })
  waitingFor: HelperWaitingForDto | null;

  @ApiProperty({ type: HelperReviewDto, nullable: true, description: 'Once it finished: what is left to review.' })
  review: HelperReviewDto | null;
}

class StoppedByDto {
  @ApiProperty({ enum: STOPPED_BY_KINDS })
  kind: StoppedByKind;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

class ConflictDto {
  @ApiProperty() path: string;
  @ApiProperty() reason: string;
}

class HelperBranchDto {
  @ApiProperty({ example: 'acme/web' }) repo: string;
  @ApiProperty({ example: '/Engineering/web' }) path: string;
  @ApiProperty({ example: 'otterflo/DEV-13-pricing-table-component' }) branch: string;
  @ApiProperty({ type: String, nullable: true }) headSha: string | null;
  @ApiProperty() pushed: boolean;
}

class HelperResultPullRequestDto {
  @ApiProperty() repo: string;
  @ApiProperty() number: number;
  @ApiProperty() url: string;
  @ApiProperty() state: string;
  @ApiProperty() draft: boolean;
}

class ResultUsageDto {
  @ApiProperty({ type: Number, nullable: true }) costCents: number | null;
  @ApiProperty() minutes: number;
  @ApiProperty() inputTokens: number;
  @ApiProperty() outputTokens: number;
}

class PlanLimitDto {
  @ApiProperty() window: string;
  @ApiProperty({ type: String, nullable: true }) resetsAt: string | null;
}

/** What a helper brought back (contracts/agent-swarms.md, "HelperResult"). */
export class HelperResultDto {
  @ApiProperty({ example: 'DEV-13' })
  helper: string;

  @ApiProperty({ enum: ['finished', 'failed', 'stopped'] })
  status: 'finished' | 'failed' | 'stopped';

  @ApiProperty({ type: String, nullable: true, description: 'Cut to 8,000 characters (`truncated: true` then).' })
  summary: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Cut to 8,000 characters (`truncated: true` then).' })
  error: string | null;

  @ApiPropertyOptional({ enum: [true] })
  truncated?: true;

  @ApiProperty({ type: String, isArray: true })
  changedFiles: string[];

  @ApiProperty({ type: ConflictDto, isArray: true })
  conflicts: ConflictDto[];

  @ApiProperty({ type: ConflictDto, isArray: true, description: "Writes refused: `reason` is \"outside this helper's scope\"." })
  skipped: ConflictDto[];

  @ApiProperty({ type: HelperBranchDto, isArray: true })
  branches: HelperBranchDto[];

  @ApiProperty({ type: HelperResultPullRequestDto, isArray: true })
  pullRequests: HelperResultPullRequestDto[];

  @ApiProperty({ type: ResultUsageDto })
  usage: ResultUsageDto;

  @ApiProperty({ type: StoppedByDto, nullable: true })
  stoppedBy: StoppedByDto | null;

  @ApiProperty({ type: PlanLimitDto, nullable: true })
  planLimit: PlanLimitDto | null;
}

class SwarmLeftDto {
  @ApiProperty({ example: 140 }) costCents: number;
  @ApiProperty({ example: 15 }) minutes: number;
}

class SwarmLimitsDto {
  @ApiProperty({ example: 8 }) maxPerLead: number;
  @ApiProperty({ example: 4 }) maxAtOnce: number;
  @ApiProperty({ example: 1 }) maxDepth: number;
}

/** A swarm as `start_helpers` and the lists show it. */
export class SwarmSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: SwarmLeftDto, description: 'What the pool has left for new slices.' })
  left: SwarmLeftDto;

  @ApiProperty({ example: 3, description: 'Helpers going: starting, working or waiting for their person.' })
  going: number;

  @ApiProperty({ example: 1, description: 'Helpers waiting for a place in the tree (`maxAtOnce`).' })
  pending: number;

  @ApiProperty({ example: 4, description: 'Helpers the tree started, ended ones included.' })
  total: number;

  @ApiProperty({ type: SwarmLimitsDto })
  limits: SwarmLimitsDto;
}

/** `GET /v1/runs/:runId/helpers`. */
export class HelpersListDto {
  @ApiProperty({ type: SwarmSummaryDto, nullable: true, description: 'Null for a run that started no helpers.' })
  swarm: SwarmSummaryDto | null;

  @ApiProperty({
    type: HelperDto,
    isArray: true,
    description: "In the order they were started. A reader who can't see a helper's task gets `{ hidden: true, team }` in its place.",
  })
  helpers: Array<HelperDto | { hidden: true; team: string }>;
}

/** `GET /v1/swarms/:swarmId`. */
export class SwarmDetailDto {
  @ApiProperty({ type: SwarmSummaryDto })
  swarm: SwarmSummaryDto;

  @ApiProperty({ type: LeadRefDto })
  lead: LeadRefDto;

  @ApiProperty({ type: HelperDto, isArray: true, description: "In the order they were started; `{ hidden: true, team }` for a helper whose task the reader can't see." })
  helpers: Array<HelperDto | { hidden: true; team: string }>;
}

export class ListHelpersQueryDto {
  @ApiPropertyOptional({ example: 'going', description: 'States separated by commas, or `going` (pending, queued, working, needs_person). Default: every state.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  state?: string;
}

/** `POST /v1/runs/:runId/stop` and `POST /v1/swarms/:swarmId/stop`. */
export class HelpersStoppingDto {
  @ApiProperty({ example: 3, description: 'Helpers asked to stop with it, pending ones included.' })
  helpersStopping: number;
}

/** `POST /v1/runs/:runId/review-all`, `POST /v1/swarms/:swarmId/review-all`. */
export class ReviewAllDto {
  @ApiProperty({ enum: ['keep', 'rewind'] })
  @IsIn(['keep', 'rewind'])
  decision: 'keep' | 'rewind';
}

class ReviewAllFileDto {
  @ApiProperty() path: string;
  @ApiProperty({ format: 'uuid' }) nodeId: string;
  @ApiProperty({ format: 'uuid' }) runId: string;
  @ApiProperty({ enum: ['keep', 'rewind'] }) decision: 'keep' | 'rewind';
  @ApiProperty({ enum: ['kept', 'rewound', 'conflict', 'not_found'] }) result: 'kept' | 'rewound' | 'conflict' | 'not_found';
}

class ReviewAllTaskDto {
  @ApiProperty({ example: 'DEV-13' }) id: string;
  @ApiProperty({ example: 'done' }) status: string;
}

export class ReviewAllResultDto {
  @ApiProperty({ type: ReviewAllFileDto, isArray: true, description: 'Every file the lead and its helpers changed.' })
  files: ReviewAllFileDto[];

  @ApiProperty({ type: ReviewAllTaskDto, isArray: true, description: 'Helper tasks moved: to Done by Keep all, to Canceled by Rewind all.' })
  tasks: ReviewAllTaskDto[];
}

class TurnUsageDto {
  @ApiProperty() @IsInt() @Min(0) inputTokens: number;
  @ApiProperty() @IsInt() @Min(0) outputTokens: number;

  @ApiProperty({ type: Number, nullable: true })
  @ValidateIf((_, value) => value !== null)
  @IsNumber()
  @Min(0)
  costCents: number | null;

  @ApiPropertyOptional({ description: "The run's working time so far, all turns together, in seconds." })
  @IsOptional()
  @IsInt()
  @Min(0)
  workingSeconds?: number;
}

/** `POST /internal/runs/:runId/turn-ended` and `POST /v1/runner/runs/:runId/turn-ended`. */
export class TurnEndedDto {
  @ApiProperty({ example: 1, description: "The turn that ended: 1 for the run's first prompt, then one more for each prompt after it. A repeat answers the same." })
  @IsInt()
  @Min(1)
  turn: number;

  @ApiProperty({ example: 'end_turn', description: "The agent's stop reason (ACP `stopReason`)." })
  @IsString()
  @MaxLength(100)
  stopReason: string;

  @ApiProperty({ type: TurnUsageDto, description: "The run's usage so far, all turns together." })
  @ValidateNested()
  @Type(() => TurnUsageDto)
  usage: TurnUsageDto;

  @ApiProperty({ description: 'What the run reported spent to the model proxy so far, in cents.' })
  @IsNumber()
  @Min(0)
  spentCents: number;

  @ApiProperty({ type: String, nullable: true, description: "The turn's last text." })
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200_000)
  summary: string | null;
}

export class TurnAnswerDto {
  @ApiProperty({
    enum: ['finish', 'prompt', 'park'],
    description: '`finish`: end the run as today. `prompt`: prompt the agent again with `text`. `park`: helpers still go: park the run.',
  })
  next: 'finish' | 'prompt' | 'park';

  @ApiPropertyOptional({ description: 'With `prompt`: the next prompt.' })
  text?: string;
}
