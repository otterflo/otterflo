import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { FAILURE_REASONS, type FailureReason } from '../../runs/lib/failure-reasons.js';
import { CAPS, type Cap, ONBOARDING_STEPS, type OnboardingStep, SCOREBOARD_DAYS } from '../lib/scoreboard.js';

export class ScoreboardQuery {
  @ApiPropertyOptional({ minimum: SCOREBOARD_DAYS.min, maximum: SCOREBOARD_DAYS.max, default: SCOREBOARD_DAYS.default, description: 'The window, in UTC days, today the last.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(SCOREBOARD_DAYS.min)
  @Max(SCOREBOARD_DAYS.max)
  days?: number;
}

class DayCountDto {
  @ApiProperty({ example: '2026-11-07' })
  day: string;

  @ApiProperty()
  count: number;
}

class SignupsDto {
  @ApiProperty()
  total: number;

  @ApiProperty({ type: DayCountDto, isArray: true, description: 'Every UTC day of the window, oldest first, zeros included.' })
  byDay: DayCountDto[];
}

class OnboardingStepDto {
  @ApiProperty({ enum: ONBOARDING_STEPS })
  step: OnboardingStep;

  @ApiProperty({ description: 'People who signed up in the window and reached it.' })
  people: number;
}

class FirstAnswerDto {
  @ApiProperty({ description: 'People who signed up in the window.' })
  people: number;

  @ApiProperty({ description: 'Those who have had a first useful answer: a run of theirs that finished, or a Search answer.' })
  answered: number;

  @ApiProperty({ type: Number, nullable: true, description: 'From sign-up to it, whole seconds.' })
  medianSeconds: number | null;

  @ApiProperty({ type: Number, nullable: true })
  p75Seconds: number | null;

  @ApiProperty({ type: Number, nullable: true })
  p90Seconds: number | null;
}

class ActiveWorkspaceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Acme' })
  name: string;

  @ApiProperty({ example: 'acme' })
  slug: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ description: 'Its members now.' })
  members: number;

  @ApiProperty({ type: Number, isArray: true, description: 'People active in it in each 7-day window, this one first.' })
  active: number[];
}

class WeeklyActiveDto {
  @ApiProperty({ type: String, isArray: true, description: "Each 7-day window's start, this one first." })
  weeks: string[];

  @ApiProperty({ type: ActiveWorkspaceDto, isArray: true, description: 'Busiest this week first, at most 100.' })
  workspaces: ActiveWorkspaceDto[];

  @ApiProperty({ description: 'Workspaces left out.' })
  more: number;
}

class ReasonCountDto {
  @ApiProperty({ enum: FAILURE_REASONS })
  reason: FailureReason;

  @ApiProperty()
  count: number;
}

class FailedRunsDto {
  @ApiProperty({ description: 'Runs that ended in the window.' })
  ended: number;

  @ApiProperty()
  failed: number;

  @ApiProperty({ type: ReasonCountDto, isArray: true, description: 'Most first; reasons with none left out.' })
  byReason: ReasonCountDto[];
}

class CapCountDto {
  @ApiProperty({ enum: CAPS })
  cap: Cap;

  @ApiProperty()
  count: number;
}

/** `GET /v1/server/scoreboard` (contracts/product-api.md, "Scoreboard (server admins)"). */
export class ScoreboardDto {
  @ApiProperty({ type: String, format: 'date-time' })
  generatedAt: string;

  @ApiProperty()
  days: number;

  @ApiProperty({ type: String, format: 'date-time', description: "Midnight UTC at the start of the window's first day." })
  since: string;

  @ApiProperty({ type: SignupsDto })
  signups: SignupsDto;

  @ApiProperty({ type: OnboardingStepDto, isArray: true })
  onboarding: OnboardingStepDto[];

  @ApiProperty({ type: FirstAnswerDto })
  firstAnswer: FirstAnswerDto;

  @ApiProperty({ type: WeeklyActiveDto })
  weeklyActive: WeeklyActiveDto;

  @ApiProperty({ type: FailedRunsDto })
  failedRuns: FailedRunsDto;

  @ApiProperty({ type: CapCountDto, isArray: true, description: 'Every cap, zeros included.' })
  caps: CapCountDto[];
}
