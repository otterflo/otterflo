import { ApiProperty } from '@nestjs/swagger';
import { COMBINES, type Combine, LEAD_KINDS, type LeadKind, WAIT_UNTIL, type WaitUntil } from '../lib/swarm-types.js';

// What a Run gains (contracts/agent-swarms.md, "REST", "Run"). Kept apart from swarms.dto.ts so the
// runs DTOs can import them without importing the rest.

export class HelperScopeDto {
  @ApiProperty({ type: String, isArray: true, example: ['/Engineering/web/src/pricing'], description: "Folders or files inside the helper task's folder that only this helper changes while it works." })
  write: string[];

  @ApiProperty({ type: String, isArray: true, example: [], description: 'Text files several helpers may change, only through write_file with baseVersion.' })
  shared: string[];
}

export class HelperSliceDto {
  @ApiProperty({ example: 120 })
  maxCostCents: number;

  @ApiProperty({ example: 15 })
  maxMinutes: number;
}

class LeadAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

export class LeadRefDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The lead run; null for a local agent's swarm." })
  runId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "A local agent's OAuth connection that leads, or null." })
  connectionId: string | null;

  @ApiProperty({ type: LeadAgentDto })
  agent: LeadAgentDto;

  @ApiProperty({ enum: LEAD_KINDS, description: '`chat` or `task` for a lead run, `local` for a local agent (a connection or an API key).' })
  kind: LeadKind;

  @ApiProperty({ type: String, nullable: true, example: 'DEV-12', description: "A task lead's task; null for a chat lead (its chat is never named) and a local agent." })
  taskId: string | null;
}

export class RunHelperDto {
  @ApiProperty({ format: 'uuid' })
  swarmId: string;

  @ApiProperty({ type: LeadRefDto })
  lead: LeadRefDto;

  @ApiProperty({ type: HelperScopeDto })
  scope: HelperScopeDto;

  @ApiProperty({ enum: COMBINES })
  combine: Combine;

  @ApiProperty({ type: HelperSliceDto, description: "The part of the lead's budget this helper may spend." })
  slice: HelperSliceDto;

  @ApiProperty({ example: 1, description: '1 for the first run of the helper task, then one more for each retry or follow-up.' })
  attempt: number;
}

export class SwarmCountsDto {
  @ApiProperty() pending: number;
  @ApiProperty() queued: number;
  @ApiProperty() working: number;
  @ApiProperty() needsPerson: number;
  @ApiProperty() finished: number;
  @ApiProperty() failed: number;
  @ApiProperty() stopped: number;
}

export class RunSwarmDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: SwarmCountsDto })
  counts: SwarmCountsDto;

  @ApiProperty({ example: 360, description: 'Cents the slices of helpers going reserve from the pool.' })
  reservedCents: number;

  @ApiProperty({ example: 45 })
  reservedMinutes: number;

  @ApiProperty({ example: 140, description: 'Cents the helpers that ended spent.' })
  spentCents: number;

  @ApiProperty({ example: 22 })
  spentMinutes: number;
}

export class RunHelpersWaitDto {
  @ApiProperty({ type: String, format: 'date-time' })
  since: string;

  @ApiProperty({ enum: WAIT_UNTIL, description: '`all`: every one ended, or one failed or was stopped. `any`: one ended.' })
  until: WaitUntil;

  @ApiProperty({ type: String, isArray: true, example: ['DEV-13', 'DEV-14'], description: 'The helpers waited for.' })
  helpers: string[];
}
