import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, ValidateNested } from 'class-validator';
import { KEYS_FALLBACK, type KeysFallback, PLACE_KINDS, PLACE_STATES, PLACE_WHERE_PATTERN, WHEN_AWAY, WHEN_IT_COSTS, type WhenAway, type WhenItCosts } from '../lib/places.js';
import { FALLBACK_REASONS } from '../lib/placement.js';

export class OrderPlaceDto {
  @ApiProperty({ example: 'mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11', description: '`cloud`, `machine`, `mac:<id>`, `server:<id>` or `runner:<id>`.' })
  @IsString()
  @Matches(PLACE_WHERE_PATTERN, { message: 'where must be cloud, machine, mac:<id>, server:<id> or runner:<id>' })
  where: string;
}

/** `PUT /v1/workspaces/:id/run-order/mine`. Fields left out keep what they were. */
export class PutRunOrderDto {
  @ApiProperty({ type: OrderPlaceDto, isArray: true, minItems: 1, maxItems: 5 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => OrderPlaceDto)
  order: OrderPlaceDto[];

  @ApiPropertyOptional({ enum: WHEN_IT_COSTS, description: 'What a fallback that costs does: wait (the default), ask, or go (allow).' })
  @IsOptional()
  @IsIn(WHEN_IT_COSTS)
  whenItCosts?: WhenItCosts;

  @ApiPropertyOptional({ enum: WHEN_AWAY, description: 'What a working run does when its place goes away: move (the default), ask or wait.' })
  @IsOptional()
  @IsIn(WHEN_AWAY)
  whenAway?: WhenAway;

  @ApiPropertyOptional({ minimum: 60, maximum: 1800, example: 120 })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(1800)
  moveAfterSeconds?: number;

  @ApiPropertyOptional({ description: '"Agents my runs start may use my plan" (contracts/run-locations.md, "Agents a run starts on your plan"). Left out: it stays as it was.' })
  @IsOptional()
  @IsBoolean()
  helpersOnMyPlan?: boolean;
}

export class PlaceBillingDto {
  @ApiProperty({ enum: ['plan', 'keys'], description: "plan: the person's own plan pays the model; keys: API keys do." })
  model: 'plan' | 'keys';

  @ApiProperty({ enum: ['own', 'otterflo'], description: "own: a computer the person or team runs; otterflo: Otterflo's sandbox time." })
  compute: 'own' | 'otterflo';
}

export class PlaceDto {
  @ApiProperty({ example: 'cloud' })
  where: string;

  @ApiProperty({ enum: PLACE_KINDS })
  kind: (typeof PLACE_KINDS)[number];

  @ApiProperty({ example: "Alex's MacBook Pro" })
  name: string;

  @ApiProperty({ type: PlaceBillingDto })
  billing: PlaceBillingDto;

  @ApiProperty({ enum: PLACE_STATES })
  state: (typeof PLACE_STATES)[number];

  @ApiProperty({ type: String, isArray: true, example: ['claude-code'], description: 'The harness ids it can run now.' })
  agents: string[];

  @ApiProperty({ type: String, nullable: true, description: "The API's sentence when it can't take the run." })
  reason: string | null;
}

export class RunOrderDto {
  @ApiProperty({ type: PlaceDto, isArray: true })
  order: PlaceDto[];

  @ApiProperty({ enum: WHEN_IT_COSTS })
  whenItCosts: WhenItCosts;

  @ApiProperty({ enum: WHEN_AWAY })
  whenAway: WhenAway;

  @ApiProperty({ example: 120 })
  moveAfterSeconds: number;

  @ApiProperty({ description: '"Agents my runs start may use my plan": off by default (contracts/run-locations.md, "Agents a run starts on your plan").' })
  helpersOnMyPlan: boolean;
}

export class PlacesQueryDto {
  @ApiPropertyOptional({ example: 'claude-code', description: "The agent the run would use: each place's state is for it." })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9_.-]{0,63}$/i)
  agent?: string;
}

export class PlaceAllowDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  mac?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  server?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  machine?: boolean;
}

export class OtterfloStartsDto {
  @ApiProperty({ example: 'cloud', description: '`cloud`, or a team server (`runner:<id>`).' })
  @IsString()
  @Matches(/^(cloud|runner:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)
  where: string;

  @ApiPropertyOptional({ enum: ['cloud'], nullable: true, description: 'Where they go while that server is away; null: they wait for it.' })
  @IsOptional()
  @IsIn(['cloud', null])
  then?: 'cloud' | null;
}

/** `PATCH /v1/workspaces/:id/run-locations`: owners and admins. */
export class PatchRunLocationSettingsDto {
  @ApiPropertyOptional({ type: PlaceAllowDto, description: 'Which personal places people may add and use.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => PlaceAllowDto)
  allow?: PlaceAllowDto;

  @ApiPropertyOptional({ enum: KEYS_FALLBACK })
  @IsOptional()
  @IsIn(KEYS_FALLBACK)
  keysFallback?: KeysFallback;

  @ApiPropertyOptional({ type: OtterfloStartsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => OtterfloStartsDto)
  otterfloStarts?: OtterfloStartsDto;

  @ApiPropertyOptional({ type: OrderPlaceDto, isArray: true, description: 'May hold cloud and team servers open to members.' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => OrderPlaceDto)
  defaultOrder?: OrderPlaceDto[];
}

export class RunLocationSettingsDto {
  @ApiProperty({ type: PlaceAllowDto, example: { mac: true, server: true, machine: true } })
  allow: { mac: boolean; server: boolean; machine: boolean };

  @ApiProperty({ enum: KEYS_FALLBACK })
  keysFallback: KeysFallback;

  @ApiProperty({ type: OtterfloStartsDto, example: { where: 'cloud', then: null } })
  otterfloStarts: { where: string; then: 'cloud' | null };

  @ApiProperty({ type: OrderPlaceDto, isArray: true, example: [{ where: 'cloud' }] })
  defaultOrder: { where: string }[];
}

/** `POST /v1/runs/:runId/move`. */
export class MoveRunDto {
  @ApiProperty({ example: 'cloud', description: 'The place to finish it at: `cloud`, `mac:<id>`, `server:<id>` or `runner:<id>`.' })
  @IsString()
  @Matches(PLACE_WHERE_PATTERN, { message: 'where must be cloud, mac:<id>, server:<id> or runner:<id>' })
  where: string;
}

export class PlaceRefDto {
  @ApiProperty({ example: 'mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11' })
  where: string;

  @ApiProperty({ example: "Alex's MacBook Pro" })
  name: string;
}

export class PlaceOfferDto extends PlaceRefDto {
  @ApiProperty({ type: PlaceBillingDto })
  billing: PlaceBillingDto;

  @ApiProperty({ description: 'Running it there costs money the first place would not have.' })
  costs: boolean;
}

export class RunLocationDto extends PlaceRefDto {
  @ApiProperty({ enum: PLACE_KINDS })
  kind: (typeof PLACE_KINDS)[number];

  @ApiProperty({ type: PlaceBillingDto })
  billing: PlaceBillingDto;
}

export class NotPushedDto {
  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ example: 'acme/app' })
  repo: string;

  @ApiProperty({ example: 'git_push is off', description: 'Why, in the old place’s words.' })
  reason: string;
}

export class RunFallbackDto {
  @ApiProperty({ type: PlaceRefDto })
  from: PlaceRefDto;

  @ApiProperty({ enum: FALLBACK_REASONS })
  reason: (typeof FALLBACK_REASONS)[number];

  @ApiProperty()
  billingChanged: boolean;

  @ApiProperty({ enum: ['setting', 'person'], nullable: true, description: 'Who allowed a change of who pays; null when nothing changed.' })
  allowedBy: 'setting' | 'person' | null;

  @ApiProperty({ format: 'date-time' })
  at: string;

  @ApiProperty({
    type: NotPushedDto,
    isArray: true,
    required: false,
    description: "On a moved run: the repos whose changes the old place couldn't push, which stay there (contracts/github.md, \"Moving keeps the code\").",
  })
  notPushed?: NotPushedDto[];
}

export class RunWaitingDto {
  @ApiProperty({ type: PlaceRefDto })
  for: PlaceRefDto;

  @ApiProperty({ format: 'date-time' })
  since: string;

  @ApiProperty({ enum: FALLBACK_REASONS })
  reason: (typeof FALLBACK_REASONS)[number];

  @ApiProperty({ type: PlaceOfferDto, isArray: true })
  offers: PlaceOfferDto[];
}

/** What a Run gains (contracts/run-locations.md, "Fields and events"). */
export class RunLocationFieldsDto {
  @ApiProperty({ type: RunLocationDto, nullable: true })
  location: RunLocationDto | null;

  @ApiProperty({ type: RunFallbackDto, nullable: true })
  fallback: RunFallbackDto | null;

  @ApiProperty({ type: Object, nullable: true, description: '`{ runId }` on a run a move started.' })
  movedFrom: { runId: string } | null;

  @ApiProperty({ type: RunWaitingDto, nullable: true })
  waiting: RunWaitingDto | null;
}

/** One `run_place` card in the Inbox: a run of the caller's waiting for an away place, with what could take it. */
export class InboxRunPlaceDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty({ example: 'run_place' })
  kind: 'run_place';

  @ApiProperty({ enum: ['task', 'chat'] })
  runKind: 'task' | 'chat';

  @ApiProperty({ type: String, nullable: true })
  taskId: string | null;

  @ApiProperty({ type: String, nullable: true })
  chatId: string | null;

  @ApiProperty({ type: Object, example: { id: 'claude-code', name: 'Claude Code' } })
  agent: { id: string; name: string };

  @ApiProperty({ description: 'The run was working when its place went away (Finish there), or not started yet (Run it there).' })
  working: boolean;

  @ApiProperty({ type: RunWaitingDto })
  waiting: RunWaitingDto;

  @ApiProperty({ example: "Alex's MacBook Pro is asleep. Run this in Otterflo cloud on Acme's keys?" })
  message: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Keep waiting: it left Needs you.' })
  keptWaitingAt: string | null;
}
