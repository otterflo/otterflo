import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, ValidateIf, ValidateNested } from 'class-validator';
import { DEFAULT_HELPERS_SETTINGS, HELPER_PLANS, type HelperPlans, HELPERS_SETTINGS_RANGE } from '../lib/limits.js';

// The agent settings' `helpers` field (contracts/agent-swarms.md, "Limits"): owners and admins.
// Ranges are checked by the service (helpersPatchProblem), so values above a column's most answer
// 400 in plain words.

const range = (key: 'maxPerLead' | 'maxAtOnce' | 'maxDepth' | 'retries') => HELPERS_SETTINGS_RANGE[key];

export class RoutineHelpersLimitsDto {
  @ApiProperty({ example: DEFAULT_HELPERS_SETTINGS.routines.maxPerLead, minimum: HELPERS_SETTINGS_RANGE.routines.maxPerLead.min, maximum: HELPERS_SETTINGS_RANGE.routines.maxPerLead.max })
  maxPerLead: number;

  @ApiProperty({ example: DEFAULT_HELPERS_SETTINGS.routines.maxAtOnce, minimum: HELPERS_SETTINGS_RANGE.routines.maxAtOnce.min, maximum: HELPERS_SETTINGS_RANGE.routines.maxAtOnce.max })
  maxAtOnce: number;
}

export class HelpersSettingsDto {
  @ApiProperty({ example: true, description: 'Whether runs and local agents get the helper tools at all.' })
  enabled: boolean;

  @ApiProperty({ example: 8, minimum: range('maxPerLead').min, maximum: range('maxPerLead').max, description: 'Helper runs a tree may start, retries and follow-up runs included.' })
  maxPerLead: number;

  @ApiProperty({ example: 4, minimum: range('maxAtOnce').min, maximum: range('maxAtOnce').max, description: 'Helpers working at once in a tree. More wait, pending, and start in order as one ends.' })
  maxAtOnce: number;

  @ApiProperty({ example: 1, minimum: range('maxDepth').min, maximum: range('maxDepth').max, description: 'How deep a tree may go. At 1, helpers get no helper tools.' })
  maxDepth: number;

  @ApiProperty({ example: 2, minimum: range('retries').min, maximum: range('retries').max, description: 'Runs of one helper task after its first.' })
  retries: number;

  @ApiProperty({ type: RoutineHelpersLimitsDto, description: "A routine-led tree's limits, never above the workspace's own." })
  routines: RoutineHelpersLimitsDto;

  @ApiProperty({ enum: HELPER_PLANS, example: 'allowed', description: "Whether helpers may ever use a person's own plan." })
  plans: HelperPlans;
}

export class UpdateRoutineHelpersLimitsDto {
  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  maxPerLead?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  maxAtOnce?: number | null;
}

/** A change to `helpers`: a value left out stays as it is; null goes back to its default. */
export class UpdateHelpersSettingsDto {
  @ApiPropertyOptional({ type: Boolean, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsBoolean()
  enabled?: boolean | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: range('maxPerLead').max })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  maxPerLead?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: range('maxAtOnce').max })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  maxAtOnce?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: range('maxDepth').max })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  maxDepth?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, maximum: range('retries').max })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  retries?: number | null;

  @ApiPropertyOptional({ type: UpdateRoutineHelpersLimitsDto, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => UpdateRoutineHelpersLimitsDto)
  routines?: UpdateRoutineHelpersLimitsDto | null;

  @ApiPropertyOptional({ enum: HELPER_PLANS, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(HELPER_PLANS)
  plans?: HelperPlans | null;
}
