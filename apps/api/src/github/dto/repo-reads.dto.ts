import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PR_STATES, type PullRequestState } from '../lib/github-types.js';

// The reads of a mounted repo (contracts/github.md, "Reads").

// --- requests -----------------------------------------------------------------------------------

export class RepoPullsQueryDto {
  @ApiPropertyOptional({ enum: ['open', 'closed', 'all'], default: 'open' })
  @IsOptional()
  @IsIn(['open', 'closed', 'all'])
  state?: 'open' | 'closed' | 'all';
}

export class RepoTreeQueryDto {
  @ApiPropertyOptional({ example: 'main', description: "A branch, a tag or a commit sha. Default: the mount's defaultBranch." })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  ref?: string;

  @ApiPropertyOptional({ example: 'src/export', description: 'A folder, from the repo’s top. Default: the top.' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  path?: string;

  @ApiPropertyOptional({ description: 'The `nextCursor` of the page before.' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 1000, default: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(5)
  limit?: string;
}

export class RepoFileQueryDto {
  @ApiPropertyOptional({ example: 'otterflo/DEV-12-add-csv-export' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  ref?: string;

  @ApiProperty({ example: 'src/export/csv.ts' })
  @IsString()
  @MaxLength(4096)
  path: string;
}

// --- responses ----------------------------------------------------------------------------------

export class TaskRefDto {
  @ApiProperty({ example: 'DEV-12' })
  id: string;

  @ApiProperty({ example: 'Add CSV export to orders' })
  title: string;
}

export class ChatRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, nullable: true, example: 'Tidy the styles', description: "The chat's title, for its owner; null for anyone else (chats are their own unless shared)." })
  title: string | null;
}

class MadeByAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

export class MadeByDto {
  @ApiProperty({ example: 'Alex Morgan', description: 'The person, or a GitHub login.' })
  name: string;

  @ApiProperty({ type: MadeByAgentDto, nullable: true, description: 'The agent that worked for them: "Claude Code for Alex Morgan".' })
  agent: MadeByAgentDto | null;
}

export class CheckDto {
  @ApiProperty({ example: 'tests' })
  name: string;

  @ApiProperty({ example: 'completed', description: '`queued`, `in_progress` or `completed`.' })
  status: string;

  @ApiProperty({ type: String, nullable: true, example: 'failure' })
  conclusion: string | null;

  @ApiProperty({ type: String, nullable: true })
  url: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  completedAt: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Its output’s title and summary, at most 400 characters, from outside Otterflo.' })
  summary: string | null;
}

export class CheckSummaryDto {
  @ApiProperty()
  total: number;

  @ApiProperty()
  passed: number;

  @ApiProperty()
  failed: number;

  @ApiProperty()
  running: number;
}

export class RepoPullRequestDto {
  @ApiProperty({ example: 482 })
  number: number;

  @ApiProperty()
  url: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: PR_STATES })
  state: PullRequestState;

  @ApiProperty()
  draft: boolean;

  @ApiProperty({ type: String, nullable: true })
  headSha: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  mergedAt: string | Date | null;
}

export class RepoBranchDto {
  @ApiProperty({ example: 'otterflo/DEV-12-add-csv-export' })
  name: string;

  @ApiProperty({ description: "The mount's defaultBranch." })
  default: boolean;

  @ApiProperty({ type: String, nullable: true, description: "Its commit; null for a task's branch that isn't on GitHub yet." })
  sha: string | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Commits it has that the default branch doesn’t.' })
  ahead: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Commits the default branch has that it doesn’t.' })
  behind: number | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Its newest commit’s date.' })
  updatedAt: string | null;

  @ApiProperty({ description: "A run's git_push card for it waits for a person. False for a chat the caller can't open, whatever waits there." })
  waitingPush: boolean;

  @ApiProperty({ type: Number, nullable: true, description: 'The commits that waiting push holds: those not on GitHub yet. Null when no push waits or its card doesn’t say.' })
  waitingCommits: number | null;

  @ApiProperty({ type: TaskRefDto, nullable: true })
  task: TaskRefDto | null;

  @ApiProperty({ type: ChatRefDto, nullable: true, description: "A chat's branch (2026-12-18). Null for a chat the caller can't open: its branch is listed only once it reached GitHub." })
  chat: ChatRefDto | null;

  @ApiProperty({ type: MadeByDto, nullable: true })
  by: MadeByDto | null;

  @ApiProperty({ type: RepoPullRequestDto, nullable: true })
  pullRequest: RepoPullRequestDto | null;
}

export class RepoPullDto {
  @ApiProperty({ example: 482 })
  number: number;

  @ApiProperty()
  url: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: PR_STATES })
  state: PullRequestState;

  @ApiProperty()
  draft: boolean;

  @ApiProperty({ example: 'otterflo/DEV-12-add-csv-export', description: 'Its head.' })
  branch: string;

  @ApiProperty({ example: 'main' })
  baseBranch: string;

  @ApiProperty({ type: String, nullable: true })
  headSha: string | null;

  @ApiProperty({ type: MadeByDto, nullable: true })
  by: MadeByDto | null;

  @ApiProperty({ type: TaskRefDto, nullable: true })
  task: TaskRefDto | null;

  @ApiProperty({ type: CheckDto, isArray: true, description: 'On its head; open pull requests only.' })
  checks: CheckDto[];

  @ApiProperty({ type: CheckSummaryDto, nullable: true, description: 'Null when the checks weren’t read.' })
  checkSummary: CheckSummaryDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  createdAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;
}

class EntryCommitDto {
  @ApiProperty()
  sha: string;

  @ApiProperty()
  message: string;

  @ApiProperty({ type: String, format: 'date-time' })
  date: string;
}

class FolderCommitDto extends EntryCommitDto {
  @ApiProperty({ example: 'Sam Taylor' })
  author: string;
}

export class RepoEntryDto {
  @ApiProperty({ example: 'csv.ts' })
  name: string;

  @ApiProperty({ example: 'src/export/csv.ts' })
  path: string;

  @ApiProperty({ enum: ['folder', 'file'] })
  kind: 'folder' | 'file';

  @ApiProperty({ type: Number, nullable: true, description: 'Bytes; null for a folder or a submodule.' })
  size: number | null;

  @ApiProperty({ type: EntryCommitDto, nullable: true })
  lastCommit: EntryCommitDto | null;

  @ApiProperty({ enum: ['added', 'modified'], nullable: true, description: 'Against the default branch; files only.' })
  change: 'added' | 'modified' | null;
}

export class RepoTreeDto {
  @ApiProperty({ example: 'main' })
  ref: string;

  @ApiProperty({ description: 'The commit `ref` is at.' })
  sha: string;

  @ApiProperty({ example: '', description: '"" at the top.' })
  path: string;

  @ApiProperty({ type: FolderCommitDto, nullable: true })
  lastCommit: FolderCommitDto | null;

  @ApiProperty({ type: RepoEntryDto, isArray: true })
  entries: RepoEntryDto[];

  @ApiProperty({ description: 'Entries in the folder.' })
  total: number;

  @ApiProperty({ type: String, nullable: true })
  nextCursor: string | null;
}

export class RepoFileDto {
  @ApiProperty({ example: 'main' })
  ref: string;

  @ApiProperty()
  sha: string;

  @ApiProperty({ example: 'src/export/csv.ts' })
  path: string;

  @ApiProperty({ description: 'Bytes.' })
  size: number;

  @ApiProperty()
  binary: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'Its first 1 MiB as UTF-8; null when binary.' })
  text: string | null;

  @ApiProperty()
  truncated: boolean;

  @ApiProperty({ enum: ['added', 'modified'], nullable: true })
  change: 'added' | 'modified' | null;

  @ApiProperty({ type: Number, isArray: true, description: 'Line numbers `ref` added or changed against the default branch.' })
  addedLines: number[];
}
