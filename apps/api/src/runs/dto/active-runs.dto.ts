import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ACTIVE_RUN_KINDS, type ActivePlaceKind, type ActiveRunKind } from '../lib/active-runs.js';
import { PersonRefDto } from './runs.dto.js';

class ActiveRunTargetDto {
  @ApiPropertyOptional({ format: 'uuid', description: "A chat run's chat (a routine's chat run included)." })
  chatId?: string;

  @ApiPropertyOptional({ example: 'MKT-12', description: "A task run's task, by its readable ID." })
  taskId?: string;

  @ApiPropertyOptional({ example: '/Marketing/Designs/Spring/Instagram feed ad.html', description: "A fix run's file." })
  path?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The routine that started the run.' })
  routineId?: string;
}

class ActiveRunWaitingDto {
  @ApiProperty({
    enum: ['approval', 'place'],
    description: "`approval`: a card waits for the caller's answer. `place`: the caller's run waits for an away place, and they choose where it runs.",
  })
  kind: 'approval' | 'place';

  @ApiProperty({ example: 'Save plan.md', description: "What the caller does: the card's title, or \"Choose where it runs\"." })
  label: string;
}

class ActiveRunPlaceDto {
  @ApiProperty({ enum: ['cloud', 'mac', 'server', 'runner', 'machine'] })
  kind: ActivePlaceKind;

  @ApiProperty({ example: 'Otterflo cloud', description: "Otterflo cloud, a Mac's name, a server's or a runner's." })
  name: string;
}

class ActiveRunHelpersDto {
  @ApiProperty({ example: 2, description: 'The agents it started that are going: waiting for a place, starting, working or waiting for their person.' })
  going: number;

  @ApiProperty({ example: 3, description: 'Every agent it started.' })
  total: number;
}

class ActiveRunAgentDto {
  @ApiProperty({ example: 'otterflo' })
  id: string;

  @ApiProperty({ example: 'Otterflo' })
  name: string;
}

export class ActiveRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ACTIVE_RUN_KINDS, description: "The run's kind, or `routine` for a routine's chat or task run." })
  kind: ActiveRunKind;

  @ApiProperty({
    example: 'Draft launch emails',
    description: "The chat's title (else its message's first line), the task's title, \"Fixing <file name>\", or the routine's name.",
  })
  title: string;

  @ApiProperty({ type: ActiveRunTargetDto, description: 'What opening the run opens. Only the keys that apply.' })
  target: ActiveRunTargetDto;

  @ApiProperty({
    enum: ['queued', 'running', 'waiting_approval', 'waiting_helpers'],
    description:
      '`waiting_helpers`: a lead waiting for the agents it started (contracts/agent-swarms.md). It is still going but not at work: it holds no place ' +
      '(`place` is where it ran, and wakes), its `currentStep` is null and its clock is stopped.',
  })
  status: 'queued' | 'running' | 'waiting_approval' | 'waiting_helpers';

  @ApiProperty({ type: ActiveRunWaitingDto, nullable: true, description: 'Set only while the run waits for the caller.' })
  waiting: ActiveRunWaitingDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Reading Q4 roadmap.md',
    description:
      "Its newest step's line, named as the run view names steps (`@otterflo/agent-registry/step-names`), in the present tense. " +
      "Only for the caller's own runs and task runs nothing hides from them; null for others, whose steps come " +
      "through the run's events as the caller may see them.",
  })
  currentStep: string | null;

  @ApiProperty({ type: ActiveRunPlaceDto })
  place: ActiveRunPlaceDto;

  @ApiProperty({ type: String, format: 'date-time', description: 'When it started, or when it was created while it is queued.' })
  startedAt: Date;

  @ApiProperty({ type: Number, nullable: true, example: 0.42, description: 'What it has cost so far, in dollars. Null when its model has no price.' })
  costUsd: number | null;

  @ApiProperty({ type: ActiveRunAgentDto })
  agent: ActiveRunAgentDto;

  @ApiProperty({ type: PersonRefDto, description: 'The person the run acts for.' })
  startedBy: PersonRefDto;

  @ApiProperty({ description: 'Whether the caller may stop it (`POST /v1/runs/:runId/stop`). Stopping a lead stops the agents it started too.' })
  canStop: boolean;

  @ApiProperty({
    type: ActiveRunHelpersDto,
    nullable: true,
    description: 'On a run that started agents (contracts/agent-swarms.md): how many of them are going, and in all. Null on any other run.',
  })
  helpers: ActiveRunHelpersDto | null;
}
