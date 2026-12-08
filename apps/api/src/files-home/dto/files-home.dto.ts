import { ApiProperty } from '@nestjs/swagger';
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

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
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

  @ApiProperty({ type: HomeChangeDto, isArray: true, description: 'Change events after `since`, newest first, at most 400.' })
  changes: HomeChangeDto[];

  @ApiProperty({ type: HomeRunDto, isArray: true, description: 'The agent runs `changes` name.' })
  runs: HomeRunDto[];

  @ApiProperty({ type: HomeCommentDto, isArray: true, description: "Others' comments after `since` on files the caller can see, newest first, at most 50." })
  comments: HomeCommentDto[];

  @ApiProperty({ description: 'Older changes after `since` were left out.' })
  more: boolean;
}

export class FilesHomeVisitDto {
  @ApiProperty({ type: String, nullable: true, format: 'date-time', description: 'Where "since you were here" starts for this visit.' })
  since: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  lastSeenAt: string;
}
