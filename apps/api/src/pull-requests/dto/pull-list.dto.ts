import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { GITHUB_LOGIN, PULL_LIST_CHECKS, PULL_LIST_SORTS, PULL_LIST_STATES, PULL_LIST_VIEWS, type PullListChecks, type PullListSort, type PullListState, type PullListView } from '../lib/pull-list.js';

// The repo page's pull request list (contracts/github.md, "The repo page").

export class PullListQueryDto {
  @ApiPropertyOptional({ enum: PULL_LIST_STATES, default: 'open' })
  @IsOptional()
  @IsIn(PULL_LIST_STATES)
  state?: PullListState;

  @ApiPropertyOptional({ enum: PULL_LIST_VIEWS, default: 'all', description: 'The quick view: all, needs your review, yours, from agents, checks failing.' })
  @IsOptional()
  @IsIn(PULL_LIST_VIEWS)
  view?: PullListView;

  @ApiPropertyOptional({ example: 'samtaylor', description: 'Pull requests by this GitHub login.' })
  @IsOptional()
  @IsString()
  @Matches(GITHUB_LOGIN, { message: 'author must be a GitHub login.' })
  author?: string;

  @ApiPropertyOptional({ enum: PULL_LIST_CHECKS })
  @IsOptional()
  @IsIn(PULL_LIST_CHECKS)
  checks?: PullListChecks;

  @ApiPropertyOptional({ maxLength: 256, description: 'Words to find; each is searched as a word, never a qualifier.' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  q?: string;

  @ApiPropertyOptional({ enum: PULL_LIST_SORTS, default: 'updated' })
  @IsOptional()
  @IsIn(PULL_LIST_SORTS)
  sort?: PullListSort;

  @ApiPropertyOptional({ description: 'The `nextCursor` or `prevCursor` of a page before.' })
  @IsOptional()
  @IsString()
  @MaxLength(600)
  cursor?: string;
}

class PullRowAuthorDto {
  @ApiProperty({ example: 'samtaylor' })
  login: string;

  @ApiProperty({ type: String, nullable: true, example: 'Sam Taylor', description: "The member's name when the login is theirs, else GitHub's." })
  name: string | null;

  @ApiProperty({ type: String, nullable: true })
  avatarUrl: string | null;

  @ApiProperty({ enum: ['person', 'bot'] })
  kind: 'person' | 'bot';
}

class PullRowPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

class PullRowChecksDto {
  @ApiProperty({ enum: ['passed', 'failed', 'running', 'none'] })
  state: 'passed' | 'failed' | 'running' | 'none';

  @ApiProperty()
  total: number;

  @ApiProperty()
  passed: number;

  @ApiProperty()
  failed: number;

  @ApiProperty()
  running: number;
}

export class PullRowDto {
  @ApiProperty({ example: 1482 })
  number: number;

  @ApiProperty({ example: 'Retry-After on rate-limited pricing calls' })
  title: string;

  @ApiProperty()
  url: string;

  @ApiProperty({ enum: ['open', 'closed', 'merged'] })
  state: 'open' | 'closed' | 'merged';

  @ApiProperty()
  draft: boolean;

  @ApiProperty({ example: 'otterflo/ACME-131-cursor-pagination', description: 'Its head.' })
  branch: string;

  @ApiProperty({ example: 'main' })
  baseBranch: string;

  @ApiProperty({ type: PullRowAuthorDto, nullable: true })
  author: PullRowAuthorDto | null;

  @ApiProperty({ type: PullRowPersonDto, nullable: true, description: 'Otterflo opened it for this person: "Otterflo for Alex Morgan".' })
  openedFor: PullRowPersonDto | null;

  @ApiProperty({ type: PullRowChecksDto })
  checks: PullRowChecksDto;

  @ApiProperty({ enum: ['approved', 'changes_requested', 'review_required'], nullable: true })
  review: 'approved' | 'changes_requested' | 'review_required' | null;

  @ApiProperty({ description: 'Conversation and review comments.' })
  comments: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  createdAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;
}

class PullListCountsDto {
  @ApiProperty({ type: Number, nullable: true })
  open: number | null;

  @ApiProperty({ type: Number, nullable: true })
  closed: number | null;
}

class PullListViewsDto {
  @ApiProperty()
  all: number;

  @ApiProperty({ type: Number, nullable: true, description: 'Null without a GitHub account.' })
  review: number | null;

  @ApiProperty()
  mine: number;

  @ApiProperty({ type: Number, nullable: true, description: "Null when the server can't tell which App it acts as." })
  agents: number | null;

  @ApiProperty()
  failing: number;
}

class PullListViewerDto {
  @ApiProperty({ type: String, nullable: true })
  login: string | null;

  @ApiProperty()
  needsReconnect: boolean;
}

export class PullListDto {
  @ApiProperty({ type: PullRowDto, isArray: true })
  items: PullRowDto[];

  @ApiProperty({ description: 'Rows in the view, state and filters asked; GitHub stops at 1,000.' })
  total: number;

  @ApiProperty({ description: "The first row's place: 0 on the first page." })
  offset: number;

  @ApiProperty({ example: 25 })
  pageSize: number;

  @ApiProperty({ type: String, nullable: true })
  prevCursor: string | null;

  @ApiProperty({ type: String, nullable: true })
  nextCursor: string | null;

  @ApiProperty({ type: PullListCountsDto, description: 'Open and closed with the filters, whatever the view.' })
  counts: PullListCountsDto;

  @ApiProperty({ type: PullListViewsDto, description: "Each view's count in the state asked, with the filters." })
  views: PullListViewsDto;

  @ApiProperty({ type: PullListViewerDto })
  viewer: PullListViewerDto;
}
