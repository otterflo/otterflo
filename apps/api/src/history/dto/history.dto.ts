import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { WorkPullRequestDto } from '../../chats/dto/chat-work.dto.js';
import { CHANGE_KINDS, type ChangeKind } from '../../files-home/lib/changes.js';
import { RUN_KINDS, RUN_STATUSES, type RunKind, type RunStatus } from '../../runs/lib/run-types.js';
import { HISTORY_WHO, type HistoryWho } from '../lib/told.js';

/** Changes in a page when the caller doesn't say, and at most. */
export const PAGE = 60;
export const MAX_PAGE = 100;
/** Folders in one question, at most. */
export const MAX_FOLDERS = 20;
/** What `teamId` takes for the caller's own Private folder, which is no team's. */
export const PRIVATE = 'private';
const TEAM = /^(private|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const UNDO_STATES = ['pending', 'done', 'conflict', 'failed'] as const;
export type RepoChangeUndo = (typeof UNDO_STATES)[number];

export class HistoryQueryDto {
  @ApiPropertyOptional({ description: 'The `nextCursor` of the page before: older changes. Without it, the newest.' })
  @IsOptional()
  @IsString()
  before?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_PAGE, default: PAGE, description: 'How many changes, of all three kinds together.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  limit?: number;

  @ApiPropertyOptional({ enum: HISTORY_WHO, default: 'everyone', description: 'What people did themselves, or what agents did (Otterflo too).' })
  @IsOptional()
  @IsIn(HISTORY_WHO)
  who?: HistoryWho;

  @ApiPropertyOptional({
    description: `Only changes made in one team folder, by its team's id, or \`${PRIVATE}\` for your own Private folder. Changes made in a folder before it moved to another team folder count for the one it was in.`,
  })
  @IsOptional()
  @Matches(TEAM, { message: `teamId must be a team's id, or ${PRIVATE}` })
  teamId?: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    maxItems: MAX_FOLDERS,
    description: 'Only what is directly in these folders, what was deleted there too. Give it once for each folder. Folders you cannot open are left out.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === undefined || Array.isArray(value) ? value : [value]))
  @IsArray()
  @ArrayMaxSize(MAX_FOLDERS)
  @IsUUID(undefined, { each: true })
  folderId?: string[];
}

class HistoryAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

class HistoryPersonDto {
  @ApiProperty()
  userId: string;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;
}

class HistoryRoutineDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Weekly bug digest' })
  name: string;
}

class HistoryAuthorDto extends HistoryPersonDto {
  @ApiProperty({ type: HistoryAgentDto, nullable: true, description: 'Null when the person did it themselves.' })
  agent: HistoryAgentDto | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'The run that did it; `runs` has it.' })
  runId: string | null;

  @ApiProperty({ type: String, nullable: true, example: "Sam's MacBook Pro", description: 'The computer the desktop app did it from.' })
  device: string | null;
}

class HistoryPlaceDto {
  @ApiProperty({ example: 'Launch notes.md' })
  name: string;

  @ApiProperty({ example: '/Marketing/Spring launch/Launch notes.md' })
  path: string;

  @ApiProperty({ format: 'uuid', description: 'The folder it was in.' })
  parentId: string;
}

export class HistoryChangeDto {
  @ApiProperty({ example: '4821', description: 'Its newest event in the change log. A change that goes on gets a new one.' })
  id: string;

  @ApiProperty({ example: '4807', description: 'Its oldest event in the change log. It stays the same while a change goes on.' })
  firstId: string;

  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ format: 'uuid' })
  rootId: string;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'The folder it was in; null when you cannot open that folder now.' })
  parentId: string | null;

  @ApiProperty({ enum: ['file', 'folder'] })
  nodeKind: 'file' | 'folder';

  @ApiProperty({ example: 'Spring launch brief.md', description: 'What it was called then.' })
  name: string;

  @ApiProperty({ example: '/Marketing/Spring launch/Spring launch brief.md', description: 'Where it was then, with its folders as they are called now.' })
  path: string;

  @ApiProperty({ type: String, nullable: true, example: 'text/markdown' })
  mediaType: string | null;

  @ApiProperty({
    enum: CHANGE_KINDS,
    description: '`create` for a file that was made and saved again since. `restore`: an older version was put back, or a deleted thing was brought back (then `fromVersion` is `version`).',
  })
  kind: ChangeKind;

  @ApiProperty({ type: Number, nullable: true, example: 11, description: 'The version before it. Null when it made the file, and for what saves no version.' })
  fromVersion: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 14, description: 'The version it left. Null for a folder, a rename, a move and a delete.' })
  version: number | null;

  @ApiProperty({ type: HistoryPlaceDto, nullable: true, description: 'Where a renamed or moved thing was before. Null when you cannot open that place now, and for every other kind.' })
  before: HistoryPlaceDto | null;

  @ApiProperty({ description: 'It is not there now: it was deleted.' })
  gone: boolean;

  @ApiProperty({ type: HistoryAuthorDto })
  by: HistoryAuthorDto;

  @ApiProperty({ type: String, format: 'date-time' })
  startedAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

export class HistoryRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: RUN_KINDS })
  kind: RunKind;

  @ApiProperty({ enum: RUN_STATUSES })
  status: RunStatus;

  @ApiProperty({ type: HistoryAgentDto })
  agent: HistoryAgentDto;

  @ApiProperty({ type: HistoryPersonDto, description: 'Who the agent worked for.' })
  person: HistoryPersonDto;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Only on your own runs.' })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'DEV-14', description: 'Only on your own runs.' })
  taskId: string | null;

  @ApiProperty({ type: HistoryRoutineDto, nullable: true, description: 'The routine that started it, when you can see that routine.' })
  routine: HistoryRoutineDto | null;

  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  finishedAt: string | null;
}

export class HistoryRepoChangeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid', description: 'The branch it is on: the same for all that one chat or task did in a repo.' })
  branchId: string;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: "The run that did it; null when you cannot read its chat or open its task, and then its lines aren't yours to read either." })
  runId: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 2, description: "Which turn of the run. Null when `runId` is, and for a push no turn was reported for (a run on a person's own computer), which has no `added` either." })
  turn: number | null;

  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ example: 'acme/api' })
  repo: string;

  @ApiProperty({ example: 'api', description: "The repo's own name, without its owner." })
  name: string;

  @ApiProperty({ example: '/Engineering/api' })
  path: string;

  @ApiProperty({ format: 'uuid', description: 'The team folder it sits in.' })
  teamId: string;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: "The repo's folder; null for a repo mounted before folders had one." })
  nodeId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'otterflo/DEV-14-login', description: "Null when it came from someone else's chat, whose title it would tell, or from a task you cannot open." })
  branch: string | null;

  @ApiProperty({ example: 'Add Retry-After to 429 answers' })
  title: string;

  @ApiProperty({ type: HistoryAgentDto })
  agent: HistoryAgentDto;

  @ApiProperty({ type: HistoryPersonDto, description: 'Who the agent worked for.' })
  person: HistoryPersonDto;

  @ApiProperty({ type: HistoryRoutineDto, nullable: true, description: 'The routine that started its run, when you can see that routine.' })
  routine: HistoryRoutineDto | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Only for your own chats.' })
  chatId: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 64, description: 'Lines, files and commits of this turn alone. Null when nobody counted them.' })
  added: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 21 })
  removed: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 3 })
  files: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 2 })
  commits: number | null;

  @ApiProperty({ description: 'GitHub has it.' })
  pushed: boolean;

  @ApiProperty({ enum: UNDO_STATES, nullable: true, description: 'Where its undo stands, when someone asked for one.' })
  undo: RepoChangeUndo | null;

  @ApiProperty({ type: WorkPullRequestDto, nullable: true })
  pullRequest: WorkPullRequestDto | null;

  @ApiProperty({ type: String, format: 'date-time', description: 'When the turn ended; when it was pushed, if you cannot read its chat or open its task.' })
  at: string;
}

export class HistoryRoutineChangeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: HistoryRoutineDto })
  routine: HistoryRoutineDto;

  @ApiProperty({ format: 'uuid', description: 'The team folder it was in.' })
  teamId: string;

  @ApiProperty({ example: 4, description: 'Its number among the changes to that routine.' })
  version: number;

  @ApiProperty({ example: 'changed' })
  kind: string;

  @ApiProperty({ type: String, nullable: true, description: 'Why, for a routine that was paused.' })
  reason: string | null;

  @ApiProperty({ type: [String], example: ['instruction'], description: 'What changed, by the names `PATCH /v1/routines/{id}` takes.' })
  fields: string[];

  @ApiProperty({ type: HistoryPersonDto, nullable: true, description: 'Null: Otterflo itself.' })
  by: HistoryPersonDto | null;

  @ApiProperty({ type: HistoryAgentDto, nullable: true })
  agent: HistoryAgentDto | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  runId: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  chatId: string | null;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true, description: 'Those fields before it.' })
  before: Record<string, unknown> | null;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  after: Record<string, unknown> | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

export class HistoryDto {
  @ApiProperty({ type: String, nullable: true, format: 'date-time', description: 'Where your visit before this one ended, as Files Home counts them. Null before your first visit is over.' })
  since: string | null;

  @ApiProperty({ type: [HistoryChangeDto], description: 'Changes to files and folders, newest first.' })
  changes: HistoryChangeDto[];

  @ApiProperty({ type: [HistoryRunDto], description: 'The runs the three lists of changes name, each once, newest first.' })
  runs: HistoryRunDto[];

  @ApiProperty({ type: [HistoryRepoChangeDto], description: 'What each turn of an agent changed in a repo, newest first.' })
  repoChanges: HistoryRepoChangeDto[];

  @ApiProperty({ type: [HistoryRoutineChangeDto], description: 'Changes to routines, newest first.' })
  routineChanges: HistoryRoutineChangeDto[];

  @ApiProperty({ type: String, nullable: true, description: 'Send it as `before` for older changes. Null when there are none. A page can be empty and still have one.' })
  nextCursor: string | null;
}
