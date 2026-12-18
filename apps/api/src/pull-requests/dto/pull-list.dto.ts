import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { GITHUB_LOGIN, PULL_LIST_CHECKS, PULL_LIST_SORTS, PULL_LIST_STATES, PULL_LIST_VIEWS, type PullListChecks, type PullListSort, type PullListState, type PullListView } from '../lib/pull-list.js';
import { FALLBACK_REASONS, type FallbackReason } from '../lib/pull-list-trouble.js';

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

  @ApiProperty({ type: Number, nullable: true, description: 'Conversation and review comments; null when not known (the open list the page falls back to).' })
  comments: number | null;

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
  @ApiProperty({ description: 'The rows of All in the state asked: `counts[state]`.' })
  all: number;

  @ApiProperty({ type: Number, nullable: true, description: 'Always null: the quick views’ counts are `GET …/pull-request-list/views` (2026-12-18).' })
  review: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Always null, as `review`.' })
  mine: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Always null, as `review`.' })
  agents: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Always null, as `review`.' })
  failing: number | null;
}

class PullListFallbackDto {
  @ApiProperty({ enum: FALLBACK_REASONS, description: 'Why the list fell back: the App’s new permissions not accepted, a rate limit, GitHub refusing the App, GitHub out of reach, or another refusal.' })
  reason: FallbackReason;

  @ApiProperty({ example: "Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub." })
  message: string;

  @ApiProperty({ type: String, nullable: true, description: 'The installation’s page on GitHub, where its owner accepts the permissions; null when not known.' })
  url: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When GitHub may be asked again, for a rate limit.' })
  retryAt: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'FORBIDDEN at rows.nodes.0.reviewDecision: Resource not accessible by integration', description: "GitHub's own words (each GraphQL error on a line), for the notice's Details." })
  detail: string | null;
}

class PullListNoteDto {
  @ApiProperty({ example: "Checks aren't shown. Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub." })
  message: string;

  @ApiProperty({ type: String, nullable: true })
  url: string | null;

  @ApiProperty({ type: String, nullable: true, description: "GitHub's own words, for the note's Details." })
  detail: string | null;
}

/** The quick views' counts (`GET …/pull-request-list/views`). */
export class PullViewCountsDto {
  @ApiProperty({ type: Number, nullable: true, description: 'Needs your review; null without a GitHub account. Each count is null too when GitHub refused it.' })
  review: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Yours: the login’s and those Otterflo opened for the viewer; null when GitHub refused the count.' })
  mine: number | null;

  @ApiProperty({ type: Number, nullable: true, description: "From agents; null when the server can't tell which App it acts as." })
  agents: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Checks failing; null while the installation’s checks can’t be read.' })
  failing: number | null;
}

export class PullViewsQueryDto {
  @ApiPropertyOptional({ enum: PULL_LIST_STATES, default: 'open' })
  @IsOptional()
  @IsIn(PULL_LIST_STATES)
  state?: PullListState;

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

  @ApiProperty({ type: PullListViewsDto, description: 'All’s count; the other views’ are `GET …/pull-request-list/views`.' })
  views: PullListViewsDto;

  @ApiProperty({ type: PullListViewerDto })
  viewer: PullListViewerDto;

  @ApiProperty({
    type: PullListFallbackDto,
    nullable: true,
    description: 'Set when GitHub refused the list: the rows are the open pull requests (REST), without checks, review or comments, and filters, views and paging are off.',
  })
  fallback: PullListFallbackDto | null;

  @ApiProperty({ type: PullListNoteDto, nullable: true, description: 'Set when the rows’ checks can’t be read (Checks or Commit statuses not accepted): the checks lane, Checks failing and the Checks filter are off.' })
  checksUnavailable: PullListNoteDto | null;
}
