import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { CODE_CHANGE_STATES, type CodeChangeState, UNREAD_REASONS, type UnreadReason } from '../lib/code-changes.js';

// The changes across a workspace's repos (contracts/github.md, "Changes across repos").

export class CodeChangesQueryDto {
  @ApiPropertyOptional({ enum: CODE_CHANGE_STATES, default: 'open' })
  @IsOptional()
  @IsIn(CODE_CHANGE_STATES)
  state?: CodeChangeState;

  @ApiPropertyOptional({ format: 'uuid', description: 'One repo: the counts are its alone too.' })
  @IsOptional()
  @IsUUID()
  mountId?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({ description: 'The `nextCursor` of the page before, with the same state.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  cursor?: string;
}

class CodeChangeAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

class CodeChangePersonDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Null for someone on GitHub whose account no member connected.' })
  userId: string | null;

  @ApiProperty({ example: 'Alex Morgan', description: "The member's name, else the GitHub login." })
  name: string;
}

class CodeChangeByDto {
  @ApiProperty({ type: CodeChangeAgentDto, nullable: true })
  agent: CodeChangeAgentDto | null;

  @ApiProperty({ type: CodeChangePersonDto, nullable: true })
  person: CodeChangePersonDto | null;
}

class CodeChangeSizeDto {
  @ApiProperty()
  files: number;

  @ApiProperty()
  added: number;

  @ApiProperty()
  removed: number;
}

export class CodeChangeDto {
  @ApiProperty({ example: '6f0c1b52-6f5e-4c2b-9d5e-0a8f3a1c7d21:318', description: "`<mountId>:<number>`, or the branch's own id without a pull request." })
  id: string;

  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ example: 'acme/api' })
  repo: string;

  @ApiProperty({ example: 'api' })
  name: string;

  @ApiProperty({ format: 'uuid', description: "The team whose folder it's in." })
  teamId: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The repo's folder in the workspace." })
  nodeId: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 318, description: "Its pull request's number; null for a branch without one." })
  number: number | null;

  @ApiProperty({ type: String, nullable: true, description: 'The pull request on GitHub.' })
  url: string | null;

  @ApiProperty({
    example: 'Return Retry-After on 429s',
    description: "The pull request's title, else the newest commit's subject, else the title of the caller's own chat, else the branch's name made readable.",
  })
  title: string;

  @ApiProperty({ enum: CODE_CHANGE_STATES })
  state: CodeChangeState;

  @ApiProperty()
  draft: boolean;

  @ApiProperty({ type: String, nullable: true, description: "Null for someone else's chat, and a task the caller can't open: its name holds their words." })
  branch: string | null;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'True only when GitHub says its newest commit merges now. False: a draft, or GitHub said no of that commit. Null: not known, or nothing to merge.',
  })
  ready: boolean | null;

  @ApiProperty({ type: CodeChangeByDto })
  by: CodeChangeByDto;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Its chat, when the caller can open it.' })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'ENG-14', description: 'Its task, when the caller can open it.' })
  taskId: string | null;

  @ApiProperty({ type: CodeChangeSizeDto, nullable: true, description: 'The whole change against its base; null when not known.' })
  changes: CodeChangeSizeDto | null;

  @ApiProperty({ type: String, format: 'date-time', description: 'Open: the newest work on it or word on GitHub. Merged: when it was.' })
  at: string;
}

class CodeChangeCountsDto {
  @ApiProperty({ description: "How many the open list holds. Without the pull requests of the repos in `unread` that aren't Otterflo's." })
  open: number;

  @ApiProperty({ description: 'A repo has 100 open pull requests or more, and only its newest 100 are counted: "100+".' })
  openCapped: boolean;

  @ApiProperty({ description: 'How many the merged list holds: changes made in Otterflo.' })
  merged: number;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'integer', nullable: true }, description: 'The open changes of each repo, by mount; null for one in `unread`.' })
  byMount: Record<string, number | null>;
}

class UnreadRepoDto {
  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ enum: UNREAD_REASONS, description: "Otterflo's App can't get to it, GitHub's rate limit is used up, or GitHub didn't answer in time." })
  reason: UnreadReason;
}

export class CodeChangesDto {
  @ApiProperty({ type: CodeChangeDto, isArray: true })
  items: CodeChangeDto[];

  @ApiProperty({ type: CodeChangeCountsDto, description: 'With `mountId`, of that repo alone.' })
  counts: CodeChangeCountsDto;

  @ApiProperty({ type: String, nullable: true })
  nextCursor: string | null;

  @ApiProperty({ type: UnreadRepoDto, isArray: true, description: "The repos whose open pull requests couldn't be read now. Otterflo's own changes in them are listed." })
  unread: UnreadRepoDto[];
}
