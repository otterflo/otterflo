import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Min, ValidateIf, ValidateNested } from 'class-validator';
import { AGENT_ID_PATTERN } from '../../runs/lib/agents-catalog.js';
import { REVIEW_DECISIONS, type ReviewDecision } from '../entities/file-review.entity.js';

export class ReviewAgentDto {
  @ApiProperty({ example: 'claude-code' })
  @IsString()
  @Matches(AGENT_ID_PATTERN, { message: 'agent.id must be an agent id such as claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  @IsString()
  @Length(1, 80)
  name: string;
}

export class RecordFileReviewDto {
  @ApiProperty({ example: 4, minimum: 1, description: 'The newest version reviewed: it and every version before it count as reviewed.' })
  @IsInt()
  @Min(1)
  version: number;

  @ApiProperty({ enum: REVIEW_DECISIONS, description: '`kept` the agent changes, or `rewound` them.' })
  @IsIn(REVIEW_DECISIONS)
  decision: ReviewDecision;

  @ApiPropertyOptional({ type: ReviewAgentDto, nullable: true, description: 'The agent whose changes these were, from the versions.' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => ReviewAgentDto)
  agent?: ReviewAgentDto | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, description: 'For `rewound`: the version the file went back to.' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  rewoundTo?: number | null;
}

export class ListFileReviewsQueryDto {
  @ApiPropertyOptional({ description: 'Node ids separated by commas, at most 500. Without it: all of your reviews in the workspace.' })
  @IsOptional()
  @IsString()
  nodeIds?: string;
}

export class FileReviewDto {
  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ example: 4 })
  version: number;

  @ApiProperty({ enum: REVIEW_DECISIONS })
  decision: ReviewDecision;

  @ApiProperty({ type: ReviewAgentDto, nullable: true })
  agent: ReviewAgentDto | null;

  @ApiProperty({ type: Number, nullable: true })
  rewoundTo: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  decidedAt: Date;
}
