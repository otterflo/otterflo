import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches, ValidateIf } from 'class-validator';

// The REST shapes of code changes (contracts/git-changes.md, "Shapes", "REST"). The diff types
// themselves are @otterflo/diff's; these classes document them for OpenAPI.

export class UndoTurnDto {
  @ApiProperty({ format: 'uuid', description: 'The repo whose changes from this turn are undone.' })
  @IsUUID('all')
  mountId: string;
}

export class SetFileViewedDto {
  @ApiProperty({ example: 'otterflo/chat-4f0e2a77-rate-limit' })
  @IsString()
  @Length(1, 255)
  branch: string;

  @ApiProperty({ example: 'src/middleware/rate-limit.ts' })
  @IsString()
  @Length(1, 4096)
  path: string;

  @ApiProperty()
  @IsBoolean()
  viewed: boolean;

  @ApiProperty({ type: String, nullable: true, description: "The file's `newSha` (its `oldSha` when deleted): the blob viewed. Null when the diff doesn't know it (GitHub's compare)." })
  @ValidateIf((_, value) => value !== null)
  @Matches(/^[0-9a-f]{4,64}$/)
  blobSha: string | null;
}

export class SetBranchSeenDto {
  @ApiProperty({ example: 'otterflo/chat-4f0e2a77-rate-limit' })
  @IsString()
  @Length(1, 255)
  branch: string;

  @ApiProperty({ description: 'The head the caller saw the branch at.' })
  @Matches(/^[0-9a-f]{40}$/)
  sha: string;
}

export class ChangesQueryDto {
  @ApiPropertyOptional({ enum: ['turn', 'turns', 'branch', 'commits'], default: 'branch' })
  @IsOptional()
  @IsIn(['turn', 'turns', 'branch', 'commits'])
  scope?: string;

  @ApiPropertyOptional({ format: 'uuid', description: '`scope=turn`: the run.' })
  @IsOptional()
  @IsString()
  runId?: string;

  @ApiPropertyOptional({ description: '`scope=turn`: the turn, from 1.' })
  @IsOptional()
  @Matches(/^[0-9]{1,7}$/)
  turn?: string;

  @ApiPropertyOptional({ description: '`scope=commits`: one commit, its diff.' })
  @IsOptional()
  @IsString()
  sha?: string;

  @ApiPropertyOptional({ description: 'One file, whole (no caps but 4 MiB).' })
  @IsOptional()
  @IsString()
  path?: string;

  @ApiPropertyOptional({ format: 'uuid', description: "A task's: the workspace it is in." })
  @IsOptional()
  @IsString()
  workspaceId?: string;
}

export class FileViewedDto {
  @ApiProperty()
  viewed: boolean;

  @ApiProperty({ description: 'Viewed, then the file changed: shown unchecked, "Changed since you viewed it".' })
  stale: boolean;
}

export class FileViewedAnswerDto {
  @ApiProperty()
  path: string;

  @ApiProperty({ type: FileViewedDto })
  viewed: FileViewedDto;
}

export class DiffStatsDto {
  @ApiProperty()
  files: number;

  @ApiProperty()
  additions: number;

  @ApiProperty()
  deletions: number;
}

export class MoreFilesDto {
  @ApiProperty()
  count: number;

  @ApiProperty()
  additions: number;

  @ApiProperty()
  deletions: number;
}

export class PersonRefDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class TurnUndoDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['drop', 'revert'] })
  mode: 'drop' | 'revert';

  @ApiProperty({ enum: ['pending', 'done', 'conflict', 'failed', 'moot'] })
  state: 'pending' | 'done' | 'conflict' | 'failed' | 'moot';

  @ApiProperty({ type: String, nullable: true, description: 'The reverting commit, or the checkout’s "Undo:" commit.' })
  sha: string | null;

  @ApiProperty({ type: [String] })
  conflictFiles: string[];

  @ApiProperty({ type: String, nullable: true })
  message: string | null;

  @ApiProperty({ type: PersonRefDto })
  by: PersonRefDto;

  @ApiProperty({ format: 'date-time' })
  at: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  settledAt: string | null;
}

export class UndoAbilityDto {
  @ApiProperty()
  allowed: boolean;

  @ApiProperty({ type: String, enum: ['drop', 'revert'], nullable: true })
  mode: 'drop' | 'revert' | null;

  @ApiProperty({ type: String, nullable: true, example: 'Only Alex Morgan can undo their run’s changes.' })
  reason: string | null;
}

export class TurnUndoAnswerDto {
  @ApiProperty({ type: TurnUndoDto, nullable: true })
  undo: TurnUndoDto | null;
}

export class UndoFixAnswerDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  runId: string | null;

  @ApiProperty({ enum: ['new_run', 'message'] })
  delivered: 'new_run' | 'message';
}

export class DiffFileSummaryDto {
  @ApiProperty({ example: 'src/middleware/rate-limit.ts' })
  path: string;

  @ApiProperty({ type: String, nullable: true })
  oldPath: string | null;

  @ApiProperty({ enum: ['added', 'modified', 'deleted', 'renamed', 'copied'] })
  status: string;

  @ApiProperty()
  additions: number;

  @ApiProperty()
  deletions: number;

  @ApiProperty()
  binary: boolean;

  @ApiProperty({ description: 'A lock or generated file: shown collapsed.' })
  generated: boolean;
}

export class TurnRepoChangesDto {
  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ example: 'acme/api' })
  repo: string;

  @ApiProperty({ example: '/Engineering/projects/acme/api' })
  path: string;

  @ApiProperty()
  branch: string;

  @ApiProperty()
  baseBranch: string;

  @ApiProperty({ type: DiffStatsDto })
  stats: DiffStatsDto;

  @ApiProperty({ type: [DiffFileSummaryDto], description: 'At most 50.' })
  files: DiffFileSummaryDto[];

  @ApiProperty({ type: MoreFilesDto })
  moreFiles: MoreFilesDto;

  @ApiProperty()
  commitCount: number;

  @ApiProperty()
  pushed: boolean;

  @ApiProperty({ type: TurnUndoDto, nullable: true })
  undo: TurnUndoDto | null;

  @ApiProperty({ type: UndoAbilityDto })
  canUndo: UndoAbilityDto;
}

export class RunTurnChangesDto {
  @ApiProperty()
  turn: number;

  @ApiProperty({ format: 'date-time' })
  at: string;

  @ApiProperty({ type: [TurnRepoChangesDto] })
  repos: TurnRepoChangesDto[];
}

export class RunChangesDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true })
  taskId: string | null;

  @ApiProperty({ type: [RunTurnChangesDto] })
  turns: RunTurnChangesDto[];
}

/**
 * `GET …/branches/:mountId/changes`: a ChangeSet (`scope` turn, branch or one commit), `{ turns }`
 * for `scope=turns`, or `{ commits, total, pushed, source }` for `scope=commits` without `sha`.
 * Documented loosely: the shapes are contracts/git-changes.md's.
 */
export class ChangesAnswerDto {
  @ApiPropertyOptional({ enum: ['turn', 'branch', 'commit'] })
  scope?: string;

  @ApiPropertyOptional({ enum: ['turn', 'snapshot', 'mirror', 'github'] })
  source?: string;

  @ApiPropertyOptional({ description: 'GitHub has `head.sha`.' })
  pushed?: boolean;

  @ApiPropertyOptional({ type: DiffStatsDto })
  stats?: DiffStatsDto;

  @ApiPropertyOptional({ type: 'array', items: { type: 'object' }, description: '@otterflo/diff DiffFile[], by path, at most 1,000.' })
  files?: unknown[];

  @ApiPropertyOptional({ type: 'array', items: { type: 'object' }, description: '`scope=turns`: TurnInfo[], newest first.' })
  turns?: unknown[];

  @ApiPropertyOptional({ type: 'array', items: { type: 'object' }, description: '`scope=commits`: BranchCommit[], newest first.' })
  commits?: unknown[];
}
