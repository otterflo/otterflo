import { ApiProperty } from '@nestjs/swagger';
import { ApprovalDto } from '../../approvals/dto/approvals.dto.js';
import { ActiveRunDto } from '../../runs/dto/active-runs.dto.js';

class InFlightSwarmDto {
  @ApiProperty({ format: 'uuid' })
  id: string;
}

class InFlightAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

/** A lead of the caller's with the agents it started (contracts/agent-swarms.md, "In flight": Agents at work). */
export class InFlightLeadDto {
  @ApiProperty({ type: InFlightSwarmDto })
  swarm: InFlightSwarmDto;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: "The lead run, as `GET /v1/runs/:runId` sends it, with `title` (its chat's or task's). Null for a local agent's swarm. Its pool spent is its `usage` and `swarm`.",
  })
  lead: Record<string, unknown> | null;

  @ApiProperty({ type: InFlightAgentDto, description: "The lead's agent." })
  agent: InFlightAgentDto;

  @ApiProperty({ type: String, nullable: true, example: "Alex's MacBook Pro", description: "A local agent's swarm: where it runs." })
  device: string | null;

  @ApiProperty({ type: 'object', isArray: true, additionalProperties: true, description: 'Its agents in start order, each a Helper (contracts/agent-swarms.md, "Helper").' })
  helpers: Array<Record<string, unknown>>;
}

class InFlightWatchDto {
  @ApiProperty({ description: 'Otterflo watches its checks for the person (contracts/github.md, "Watching a pull request").' })
  on: boolean;
}

class InFlightFromDto {
  @ApiProperty({ enum: ['chat', 'task'] })
  kind: 'chat' | 'task';

  @ApiProperty({ example: 'DEV-12', description: 'The chat id, or the task ID.' })
  id: string;

  @ApiProperty({ example: 'Rebuild the pricing page' })
  title: string;
}

/** An open pull request of the caller's conversations (contracts/agent-swarms.md, "In flight": Pull requests). */
export class InFlightPullRequestDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The repo's mount, which opens the pull request's page. Null when the caller can't open its folder any more: `url` is still theirs on GitHub." })
  mountId: string | null;

  @ApiProperty({ example: 'acme/web' })
  repo: string;

  @ApiProperty({ example: 12 })
  number: number;

  @ApiProperty({ example: 'Pricing table' })
  title: string;

  @ApiProperty({ example: 'https://github.com/acme/web/pull/12' })
  url: string;

  @ApiProperty({ enum: ['passing', 'failing', 'pending'], nullable: true })
  checks: 'passing' | 'failing' | 'pending' | null;

  @ApiProperty({ type: InFlightWatchDto })
  watch: InFlightWatchDto;

  @ApiProperty({ type: InFlightFromDto })
  from: InFlightFromDto;
}

/** `GET /v1/workspaces/:id/in-flight` (contracts/agent-swarms.md, "In flight"). */
export class InFlightDto {
  @ApiProperty({ type: ApprovalDto, isArray: true, description: "The caller's open cards (approvals, decision cards, merge cards), oldest first, as the approvals list sends them." })
  cards: ApprovalDto[];

  @ApiProperty({ type: InFlightLeadDto, isArray: true, description: "The caller's leads while any of their agents is going or has a pull request open." })
  leads: InFlightLeadDto[];

  @ApiProperty({ type: InFlightPullRequestDto, isArray: true })
  pullRequests: InFlightPullRequestDto[];

  @ApiProperty({ type: ActiveRunDto, isArray: true, description: "The caller's own runs at work, as `GET /v1/workspaces/:id/runs/active` sends them." })
  runs: ActiveRunDto[];
}
