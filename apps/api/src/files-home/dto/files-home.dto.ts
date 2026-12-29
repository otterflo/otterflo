import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WorkPullRequestDto } from '../../chats/dto/chat-work.dto.js';
import { RUN_STATUSES, type RunStatus } from '../../runs/lib/run-types.js';
import { CHANGE_KINDS, type ChangeKind } from '../lib/changes.js';
import { RUN_HOME_STATES, type RunHomeState } from '../lib/run-state.js';
import { SUGGESTION_REASONS, type SuggestionReason } from '../lib/suggestions.js';

class HomeAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

class HomePersonDto {
  @ApiProperty({ type: String, nullable: true, description: 'Null once their account is gone.' })
  userId: string | null;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;
}

class HomeReasonByDto extends HomePersonDto {
  @ApiProperty({ type: HomeAgentDto, nullable: true, description: 'Set when an agent did it for the person.' })
  agent: HomeAgentDto | null;
}

export class HomeSuggestionDto {
  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ format: 'uuid' })
  rootId: string;

  @ApiProperty({ example: 'Spring launch brief.md' })
  name: string;

  @ApiProperty({ example: '/Marketing/Spring launch/Spring launch brief.md' })
  path: string;

  @ApiProperty({ enum: ['file', 'folder'] })
  nodeKind: 'file' | 'folder';

  @ApiProperty({ type: String, nullable: true, example: 'text/markdown' })
  mediaType: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 7 })
  version: number | null;

  @ApiProperty({
    enum: SUGGESTION_REASONS,
    description: '`agent_changed`: an agent changed it for you and it waits for your Keep. `commented`: someone else commented. `shared`: someone moved it from their Private folder into your view. `edited`: you changed it yourself.',
  })
  reason: SuggestionReason;

  @ApiProperty({ type: String, format: 'date-time', description: 'When what the reason says happened.' })
  at: string;

  @ApiProperty({ type: HomeReasonByDto, nullable: true, description: 'Who the reason is about; null for `edited`.' })
  by: HomeReasonByDto | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: '`agent_changed`: the run that made the change, when it was recorded.' })
  runId: string | null;
}

class HomeChangeAuthorDto {
  @ApiProperty()
  userId: string;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;

  @ApiProperty({ type: HomeAgentDto, nullable: true })
  agent: HomeAgentDto | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  runId: string | null;

  @ApiProperty({ type: String, nullable: true, example: "Alex's Mac" })
  device: string | null;
}

/** A change event (contracts/change-events.md). */
export class HomeChangeDto {
  @ApiProperty({ example: 1042 })
  seq: number;

  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ format: 'uuid' })
  rootId: string;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'The folder a move brought it from. Null when you cannot open that one, and for every other kind.' })
  fromRootId: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  parentId: string | null;

  @ApiProperty({ enum: CHANGE_KINDS })
  kind: ChangeKind;

  @ApiProperty({ enum: ['file', 'folder'] })
  nodeKind: 'file' | 'folder';

  @ApiProperty({ example: 'plan.md' })
  name: string;

  @ApiProperty({ example: '/Marketing/plan.md' })
  path: string;

  @ApiProperty({ type: Number, nullable: true })
  version: number | null;

  @ApiProperty({ type: Number, nullable: true })
  size: number | null;

  @ApiProperty({ type: String, nullable: true })
  mediaType: string | null;

  @ApiProperty({ type: HomeChangeAuthorDto })
  by: HomeChangeAuthorDto;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

export class HomeRunLinesDto {
  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ type: Number, nullable: true, example: 12, description: 'Null when the file is no text, or too large to compare.' })
  added: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 3 })
  removed: number | null;
}

export class HomeRoutineDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Weekly bug digest' })
  name: string;
}

export class HomeRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: RUN_STATUSES })
  status: RunStatus;

  @ApiProperty({
    enum: RUN_HOME_STATES,
    nullable: true,
    description:
      "`working`, `waiting` (for its person's answer), then its person's review: `open`, `kept`, `rewound` or `reviewed`. Null for a run that ended with nothing to review.",
  })
  state: RunHomeState | null;

  @ApiProperty({ type: HomeAgentDto })
  agent: HomeAgentDto;

  @ApiProperty({ type: HomePersonDto, description: 'Who the run worked for.' })
  person: HomePersonDto;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: "Only on the caller's own runs." })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'MKT-12', description: "Only on the caller's own runs." })
  taskId: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  finishedAt: string | null;

  @ApiPropertyOptional({
    type: HomeRunLinesDto,
    isArray: true,
    description: 'With `include=lines`: the lines it added and removed in each of its files among `changes`. Empty until they are counted, shortly after its end.',
  })
  lines?: HomeRunLinesDto[];

  @ApiPropertyOptional({
    type: HomeRoutineDto,
    nullable: true,
    description: 'With `include=routines`: the routine that started it, for whoever can read its folder. Null for any other run.',
  })
  routine?: HomeRoutineDto | null;
}

/** A branch of a repo with new work. */
export class HomeRepoChangeDto {
  @ApiProperty({ format: 'uuid', description: "The branch's, so an entry keeps its id as the branch moves." })
  id: string;

  @ApiProperty({ example: 'acme/api' })
  repo: string;

  @ApiProperty({ example: 'api', description: "The repo's own name, without its owner." })
  name: string;

  @ApiProperty({ example: '/Engineering/api', description: "The repo's folder." })
  path: string;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Null for a repo mounted before folders had one.' })
  nodeId: string | null;

  @ApiProperty({ format: 'uuid' })
  mountId: string;

  @ApiProperty({ format: 'uuid' })
  teamId: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'otterflo/DEV-12-add-retry-after',
    description: "Null for someone else's chat: the name holds the chat's title, which is theirs.",
  })
  branch: string | null;

  @ApiProperty({
    example: 'Add Retry-After to 429 answers',
    description:
      "Its pull request's title, else its newest commit's subject, else the chat's title for the caller's own chats, else the branch's name as words. " +
      "Never the title of someone else's chat: without another name for it, `Changes in <repo>`.",
  })
  title: string;

  @ApiProperty({ type: HomeAgentDto, description: 'The agent of its newest work.' })
  agent: HomeAgentDto;

  @ApiProperty({ type: HomePersonDto, description: 'Who that agent worked for.' })
  person: HomePersonDto;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: "Only for the caller's own chats." })
  chatId: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 64,
    description: "Lines the whole branch adds against its base now. Null when that isn't known: a turn was undone since it was counted, or the last run was on a Mac.",
  })
  added: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 21 })
  removed: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 3 })
  files: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 2, description: 'Commits its agents made on it. Null when its last run was on a Mac, which reports none.' })
  commits: number | null;

  @ApiProperty({ type: WorkPullRequestDto, nullable: true })
  pullRequest: WorkPullRequestDto | null;

  @ApiProperty({ type: String, format: 'date-time', description: 'When its newest work was done; for a chat the caller cannot read, when it reached GitHub.' })
  at: string;
}

export class HomeCommentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid', description: "The thread's first comment." })
  threadId: string;

  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ format: 'uuid' })
  rootId: string;

  @ApiProperty({ description: "The file's name now." })
  name: string;

  @ApiProperty({ description: "The file's path now." })
  path: string;

  @ApiProperty({ enum: ['file', 'folder'] })
  nodeKind: 'file' | 'folder';

  @ApiProperty({ type: String, nullable: true })
  mediaType: string | null;

  @ApiProperty({ description: 'Plain text, mentions written as names, at most 280 characters.' })
  body: string;

  @ApiProperty({ type: HomePersonDto })
  author: HomePersonDto;

  @ApiProperty({ type: HomeAgentDto, nullable: true, description: 'Set when an agent wrote it for its author.' })
  agent: HomeAgentDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

export class FilesHomeDto {
  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description: "When the person's previous visit ended: changes after it are new. Null before their first visit is over (Home covers the last 7 days).",
  })
  since: string | null;

  @ApiProperty({ type: HomeSuggestionDto, isArray: true, description: 'Jump back in, at most 8, in order.' })
  suggestions: HomeSuggestionDto[];

  @ApiProperty({
    type: HomeChangeDto,
    isArray: true,
    description: 'Change events after `since`, newest first, at most 400. With `include=own` your own direct changes too, at most 400 of them, counted apart.',
  })
  changes: HomeChangeDto[];

  @ApiProperty({ type: HomeRunDto, isArray: true, description: 'The agent runs `changes` name.' })
  runs: HomeRunDto[];

  @ApiProperty({ type: HomeCommentDto, isArray: true, description: "Others' comments after `since` on files the caller can see, newest first, at most 50." })
  comments: HomeCommentDto[];

  @ApiProperty({ description: 'Older changes after `since` were left out.' })
  more: boolean;

  @ApiPropertyOptional({
    type: HomeRepoChangeDto,
    isArray: true,
    description: 'With `include=repos`: each branch of a repo the caller can open that got new work after `since`, newest first, at most 100.',
  })
  repoChanges?: HomeRepoChangeDto[];
}

export class FilesHomeVisitDto {
  @ApiProperty({ type: String, nullable: true, format: 'date-time', description: 'Where "since you were here" starts for this visit.' })
  since: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  lastSeenAt: string;
}
