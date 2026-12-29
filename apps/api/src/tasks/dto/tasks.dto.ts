import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  buildMessage,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateBy,
} from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { RunDto } from '../../runs/dto/runs.dto.js';
import { RUN_STATUSES, type RunStatus } from '../../runs/lib/run-types.js';
import { isDesignPath } from '../lib/design-path.js';
import { isIsoDate } from '../lib/fields.js';
import { isRank } from '../lib/rank.js';
import { TASK_FIELDS, TASK_ID_PATTERN, TASK_PRIORITIES, TASK_STATUSES, type TaskField, type TaskPriority, type TaskStatus } from '../lib/task-file.js';

/** YYYY-MM-DD, a date that exists. */
export const IsCalendarDate = () =>
  ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (value) => isIsoDate(value),
      defaultMessage: buildMessage((each) => `${each}$property must be a date such as 2026-12-04`),
    },
  });

const IsRank = () =>
  ValidateBy({
    name: 'isRank',
    validator: {
      validate: (value) => isRank(value),
      defaultMessage: buildMessage((each) => `${each}$property must be a fractional index rank, such as a0V`),
    },
  });

/** A design's workspace path, such as /Marketing/Projects/Spring launch/Social posts. */
const IsDesignPath = () =>
  ValidateBy({
    name: 'isDesignPath',
    validator: {
      validate: (value) => isDesignPath(value),
      defaultMessage: buildMessage((each) => `${each}$property must be the path of a design's folder, such as /Marketing/Projects/Spring launch/Social posts`),
    },
  });

/** "me" or "user:<id>": a task's reviewer is a person. */
export const REVIEWER_PATTERN = '^(me|user:[A-Za-z0-9][A-Za-z0-9._-]{0,127})$';
const REVIEWER_MESSAGE = 'reviewer must be "me" or "user:<id>"';

/** "me", "user:<id>" or "agent:<id>". */
export const ASSIGNEE_PATTERN = '^(me|(user|agent):[A-Za-z0-9][A-Za-z0-9._-]{0,127})$';
const ASSIGNEE_MESSAGE = 'assignee must be "me", "user:<id>" or "agent:<id>"';
const STATUS_LIST = new RegExp(`^(${TASK_STATUSES.join('|')})(,(${TASK_STATUSES.join('|')}))*$`);
const ONE_LINE = /^[^\r\n]*$/;
const LABEL = /^[^,\r\n]+$/;

/** Labels: trimmed, without duplicates. */
const Labels = () =>
  Transform(({ value }) =>
    Array.isArray(value) ? [...new Set(value.map((label) => (typeof label === 'string' ? label.trim() : label)))] : value,
  );

export class CreateTaskDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  teamId: string;

  @ApiPropertyOptional({ format: 'uuid', description: "A project in the team. Without one, the task goes in the team folder's tasks/." })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiProperty({ example: 'Draft launch emails', maxLength: 200 })
  @Trim()
  @IsString()
  @Length(1, 200)
  @Matches(ONE_LINE, { message: 'title must be one line' })
  title: string;

  @ApiPropertyOptional({ description: 'Markdown. Saved as the body of the task file.', maxLength: 100_000 })
  @IsOptional()
  @IsString()
  @MaxLength(100_000)
  description?: string;

  @ApiPropertyOptional({ enum: TASK_STATUSES, default: 'todo' })
  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TASK_PRIORITIES, default: 'none' })
  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriority;

  @ApiPropertyOptional({ type: String, nullable: true, pattern: ASSIGNEE_PATTERN, example: 'agent:claude-code', description: '"me", "user:<id>" (a workspace member) or "agent:<id>".' })
  @IsOptional()
  @IsString()
  @Matches(new RegExp(ASSIGNEE_PATTERN), { message: ASSIGNEE_MESSAGE })
  assignee?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, pattern: REVIEWER_PATTERN, example: 'me', description: 'Who approves: "me" or "user:<id>" (a workspace member).' })
  @IsOptional()
  @IsString()
  @Matches(new RegExp(REVIEWER_PATTERN), { message: REVIEWER_MESSAGE })
  reviewer?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '/Marketing/Projects/Spring launch/Social posts', description: 'The design the task tracks: its folder\'s path.' })
  @IsOptional()
  @IsDesignPath()
  design?: string | null;

  @ApiPropertyOptional({ type: String, isArray: true, example: ['email', 'launch'], maxItems: 20 })
  @IsOptional()
  @Labels()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 50, { each: true })
  @Matches(LABEL, { each: true, message: 'labels can\'t contain commas or line breaks' })
  labels?: string[];

  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-12-04' })
  @IsOptional()
  @IsCalendarDate()
  due?: string | null;
}

export class UpdateTaskDto {
  @ApiPropertyOptional({ example: 'Draft launch emails', maxLength: 200, description: 'Renames the file too.' })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 200)
  @Matches(ONE_LINE, { message: 'title must be one line' })
  title?: string;

  @ApiPropertyOptional({ maxLength: 100_000 })
  @IsOptional()
  @IsString()
  @MaxLength(100_000)
  description?: string;

  @ApiPropertyOptional({ enum: TASK_STATUSES, description: 'Without a rank, the task goes to the end of its new column.' })
  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TASK_PRIORITIES })
  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: TaskPriority;

  @ApiPropertyOptional({ type: String, nullable: true, pattern: ASSIGNEE_PATTERN, description: 'null unassigns.' })
  @IsOptional()
  @IsString()
  @Matches(new RegExp(ASSIGNEE_PATTERN), { message: ASSIGNEE_MESSAGE })
  assignee?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, pattern: REVIEWER_PATTERN, description: '"me" or "user:<id>"; null clears it.' })
  @IsOptional()
  @IsString()
  @Matches(new RegExp(REVIEWER_PATTERN), { message: REVIEWER_MESSAGE })
  reviewer?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '/Marketing/Projects/Spring launch/Social posts', description: "A design folder's path; null clears it." })
  @IsOptional()
  @IsDesignPath()
  design?: string | null;

  @ApiPropertyOptional({ type: String, isArray: true, maxItems: 20, description: 'Replaces the labels.' })
  @IsOptional()
  @Labels()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 50, { each: true })
  @Matches(LABEL, { each: true, message: 'labels can\'t contain commas or line breaks' })
  labels?: string[];

  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-12-04', description: 'null clears it.' })
  @IsOptional()
  @IsCalendarDate()
  due?: string | null;

  @ApiPropertyOptional({
    example: 'a0V',
    description:
      'Order within the column: a fractional index between the neighbors (the fractional-indexing package makes them).',
  })
  @IsOptional()
  @IsString()
  @IsRank()
  rank?: string;

  @ApiPropertyOptional({ minimum: 1, description: 'The version you based the change on. If the file changed since, the answer is 409 with the current task.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  baseVersion?: number;
}

export class CreateCommentDto {
  @ApiProperty({ example: 'The reminder email can go a day later.', maxLength: 20_000 })
  @IsString()
  @MaxLength(20_000)
  @Matches(/\S/, { message: 'content must not be empty' })
  content: string;
}

export class ListTasksQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({ example: 'todo,in_progress', description: 'One status, or several separated by commas.' })
  @IsOptional()
  @Matches(STATUS_LIST, { message: `status must be one or more of ${TASK_STATUSES.join(', ')}, separated by commas` })
  status?: string;

  @ApiPropertyOptional({ example: 'me', description: '"me", "user:<id>", "agent:<id>", or "none" for unassigned tasks.' })
  @IsOptional()
  @Matches(/^(me|none|(user|agent):[A-Za-z0-9][A-Za-z0-9._-]{0,127})$/, { message: 'assignee must be "me", "none", "user:<id>" or "agent:<id>"' })
  assignee?: string;

  @ApiPropertyOptional({
    enum: ['me'],
    description: '"me": the tasks the caller reviews. With status=in_review, the ones that wait for their review. Nobody else\'s can be asked for.',
  })
  @IsOptional()
  @IsIn(['me'], { message: 'reviewer must be "me"' })
  reviewer?: 'me';

  @ApiPropertyOptional({
    example: '2026-12-04',
    description: 'A day, YYYY-MM-DD: the tasks due on it or before it, late ones included. Tasks without a date are left out.',
  })
  @IsOptional()
  @IsCalendarDate()
  dueBy?: string;

  @ApiPropertyOptional({
    example: 'me',
    description: '"me" or "user:<id>": tasks whose latest agent run that person started. With status=in_review, the Inbox.',
  })
  @IsOptional()
  @Matches(/^(me|user:[A-Za-z0-9][A-Za-z0-9._-]{0,127})$/, { message: 'startedBy must be "me" or "user:<id>"' })
  startedBy?: string;

  @ApiPropertyOptional({ example: 'launch', description: 'Matches the ID, the title or the description, regardless of case.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({
    example: 'DEV-12',
    description: "A task ID: the tasks whose front matter names it as `parent`, the helper tasks of a task lead (contracts/agent-swarms.md, \"Task\").",
  })
  @IsOptional()
  @Matches(new RegExp(TASK_ID_PATTERN), { message: 'parent must be a task ID such as DEV-12.' })
  parent?: string;

  @ApiPropertyOptional({
    example: 'designs',
    description: 'More on each task, by name, with commas between them: `designs` adds the designs linked to it. An unknown name is a 400. Without it the answer has nothing more.',
  })
  @IsOptional()
  @IsString()
  include?: string;
}

export class RepairTaskDto {
  @ApiProperty({ format: 'uuid', description: 'The task file in the storage service (TaskSummary `nodeId`).' })
  @IsUUID()
  nodeId: string;

  @ApiPropertyOptional({ minimum: 1, description: 'The version you based the repair on. If the file changed since, the answer is 409 with the current task.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  baseVersion?: number;
}

export class CheckTaskDto {
  @ApiProperty({ example: '/Marketing/Tasks/MKT-12 Draft launch emails.md', maxLength: 4096, description: 'Where the file would be.' })
  @IsString()
  @Length(1, 4096)
  path: string;

  @ApiProperty({ description: 'The whole file, as it would be saved.', maxLength: 2_000_000 })
  @IsString()
  @MaxLength(2_000_000)
  text: string;
}

export class TaskWorkspaceQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      "The task's workspace: task IDs are unique within a workspace only. A signed-in person in more than one workspace must pass it " +
      "(400 otherwise); one in a single workspace may leave it out. An API key or a run token uses its own workspace. The session's " +
      'active workspace never decides.',
  })
  @IsOptional()
  @IsUUID()
  workspaceId?: string;
}

// --- responses -----------------------------------------------------------------------------

export class RefDto {
  @ApiProperty({ enum: ['user', 'agent'] })
  type: 'user' | 'agent';

  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

class AgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

/** The agent run working on a task (queued, running or waiting for approval). */
export class TaskRunningDto {
  @ApiProperty({ format: 'uuid', description: 'Follow it with GET /v1/runs/{runId}/events.' })
  runId: string;

  @ApiProperty({ example: 'Otterflo' })
  agentName: string;

  @ApiProperty({ example: 'Alex Morgan', description: 'The person the run acts for: the board shows "<agentName> for <startedFor>".' })
  startedFor: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'When the person started the run.' })
  startedAt: Date;
}

export class AuthorDto {
  @ApiProperty({ example: 'u_8d2…' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;

  @ApiProperty({ type: AgentDto, nullable: true, description: 'Set when an agent acted for the person.' })
  agent: AgentDto | null;
}

/** A helper run's lead, as an author shows it (contracts/tasks-api.md, "Shapes"). */
export class AuthorLeadDto {
  @ApiProperty({ type: AgentDto, description: "The lead's agent: the run (or local agent) that started this one." })
  agent: AgentDto;
}

/**
 * Who did something in a task's activity, or wrote a comment, with the run behind it and that run's
 * lead: screens say "OpenCode, started by Claude Code for Alex Morgan" (contracts/agent-swarms.md).
 */
export class ActivityAuthorDto extends AuthorDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The run behind it: a version's run (as the storage service records it), a comment's run, or the run itself. Null when there is none.",
  })
  runId: string | null;

  @ApiProperty({
    type: AuthorLeadDto,
    nullable: true,
    description: 'Set when that run is an agent another run started (contracts/agent-swarms.md): its lead\'s agent. Worked out when read.',
  })
  lead: AuthorLeadDto | null;
}

export class TaskLastRunDto {
  @ApiProperty({ enum: RUN_STATUSES, example: 'finished' })
  status: RunStatus;

  @ApiProperty({ example: 3, description: 'How many files the run changed (its `changedFiles`).' })
  changedFiles: number;

  @ApiProperty({
    type: AgentDto,
    nullable: true,
    description: "The agent that ran: who worked on the task last, once `running` is null again and the task is a person's. Null when the run doesn't say.",
  })
  agent: AgentDto | null;
}

/** The task whose run started this task's agent (the front matter's `parent`). */
export class TaskParentDto {
  @ApiProperty({ example: 'DEV-12' })
  id: string;

  @ApiProperty({ type: String, nullable: true, example: 'Rebuild the pricing page', description: "Null when the reader can't reach the parent task, or it is gone." })
  title: string | null;
}

class LeadAgentRefDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

/** The newest run on the task that a lead started (contracts/agent-swarms.md, "Task"). */
export class TaskHelperOfDto {
  @ApiProperty({ format: 'uuid', description: 'The helper run.' })
  runId: string;

  @ApiProperty({ format: 'uuid' })
  swarmId: string;

  @ApiProperty({ type: LeadAgentRefDto, description: "The lead's agent: \"started by Claude Code\"." })
  leadAgent: LeadAgentRefDto;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'DEV-12',
    description: 'The lead\'s task: "Started from DEV-12". Null for a chat lead (shown as "a chat run for <startedFor>", never its chat) and a local agent.',
  })
  leadTaskId: string | null;

  @ApiProperty({ example: 'Alex Morgan', description: 'The person the runs act for.' })
  startedFor: string;
}

export class TaskSummaryDto {
  @ApiProperty({ type: String, nullable: true, example: 'MKT-12', description: 'Null only for a file without an ID (see error).' })
  id: string | null;

  @ApiProperty({ example: 'Draft launch emails' })
  title: string;

  @ApiProperty({
    enum: TASK_STATUSES,
    nullable: true,
    description: 'Null when the file\'s status can\'t be read and no earlier version read cleanly (see error): the board\'s "Needs fixing" group.',
  })
  status: TaskStatus | null;

  @ApiProperty({ enum: TASK_PRIORITIES, nullable: true })
  priority: TaskPriority | null;

  @ApiProperty({ type: RefDto, nullable: true })
  assignee: RefDto | null;

  @ApiProperty({ type: RefDto, nullable: true, description: 'Who approves the task: a person (`reviewer: user:<id>` in the file).' })
  reviewer: RefDto | null;

  @ApiProperty({ type: String, isArray: true })
  labels: string[];

  @ApiProperty({ type: String, nullable: true, example: '2026-12-04' })
  due: string | null;

  @ApiProperty({ type: String, nullable: true, example: '/Marketing/Projects/Spring launch/Social posts', description: 'The design the task tracks.' })
  design: string | null;

  @ApiProperty({ type: String, nullable: true, example: '📣', description: "The task's icon from its front matter (contracts/icons-and-design-links.md), or null. Set only by people." })
  icon: string | null;

  @ApiProperty({
    type: TaskParentDto,
    nullable: true,
    description: "The task whose run started this one's agent (`parent: DEV-12` in the file), written only by start_helpers; null otherwise. It grants nothing.",
  })
  parent: TaskParentDto | null;

  @ApiProperty({
    type: TaskHelperOfDto,
    nullable: true,
    description: 'The newest run on the task that a lead started, or null: the "Started from DEV-12" line.',
  })
  helperOf: TaskHelperOfDto | null;

  @ApiProperty({ type: String, nullable: true, example: 'a0V' })
  rank: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  teamId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiProperty({ example: '/Marketing/Projects/Spring launch/Tasks/MKT-12 Draft launch emails.md' })
  path: string;

  @ApiProperty({ format: 'uuid', description: 'The task file in the storage service.' })
  nodeId: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why the file is not a valid task, in plain words for the person who has to fix it. The fields it names are shown from the last good read (`unreadFields`).',
  })
  error: string | null;

  @ApiProperty({ description: 'The file reads only by recovering a slip (a colon in a value, a missing "---", a word such as "doing"). The next change rewrites it cleanly.' })
  recovered: boolean;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 4,
    description:
      "The file version the fields come from when the file doesn't read cleanly: its last version that did (the current one, " +
      'when it reads cleanly). Null when it never read cleanly.',
  })
  lastGoodVersion: number | null;

  @ApiProperty({
    enum: TASK_FIELDS,
    isArray: true,
    example: ['status', 'title'],
    description: "The fields shown from `lastGoodVersion`, because the file can't give them now.",
  })
  unreadFields: TaskField[];

  @ApiProperty({ type: TaskRunningDto, nullable: true, description: 'The agent run working on the task, or null when none is.' })
  running: TaskRunningDto | null;

  @ApiProperty({
    type: TaskLastRunDto,
    nullable: true,
    description: "The task's newest agent run, of any status, with its agent and how many files it changed; null when it has none. In the same query as the list.",
  })
  lastRun: TaskLastRunDto | null;

  @ApiProperty({ type: RefDto, nullable: true, description: "Who started the task's latest agent run: the person it worked for." })
  startedBy: RefDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: "When the task file was made: its first version's time." })
  createdAt: Date | null;

  @ApiProperty({
    type: AuthorDto,
    nullable: true,
    description: "Who made the task: the author of the file's first version, with `agent` set when an agent made it for the person. Null for a file the index met before it kept authors.",
  })
  createdBy: AuthorDto | null;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    isArray: true,
    description:
      "Only in the list, with `include=designs`: the designs linked to the task that the caller can open now, by their folders' node ids, " +
      'in the order they were linked, 4 at most. Designs they can\'t open are left out and not counted.',
  })
  designs?: string[];
}

export class TaskDto extends TaskSummaryDto {
  @ApiProperty({ description: 'Markdown, from the body of the file.' })
  description: string;

  @ApiProperty({ example: 3, description: 'The file version. Send it back as baseVersion.' })
  version: number;

  @ApiProperty({ type: AuthorDto, nullable: true })
  updatedBy: AuthorDto | null;
}

export class CommentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'MKT-12' })
  taskId: string;

  @ApiProperty()
  content: string;

  @ApiProperty({ type: ActivityAuthorDto, description: 'The person, with the agent that wrote it for them, its run and that run\'s lead.' })
  author: ActivityAuthorDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class ChangeDto {
  @ApiProperty({ example: 'status', description: 'title, status, priority, assignee, reviewer, labels, due, design, parent, rank, description or id.' })
  field: string;

  @ApiProperty({ nullable: true, example: 'todo', description: 'Left out for description.' })
  from?: unknown;

  @ApiProperty({ nullable: true, example: 'in_progress' })
  to?: unknown;
}

export class ActivityItemDto {
  @ApiProperty({ enum: ['comment', 'version', 'run'] })
  type: 'comment' | 'version' | 'run';

  @ApiProperty({ type: String, format: 'date-time', description: 'For runs: when the run started.' })
  at: Date;

  @ApiProperty({ type: ActivityAuthorDto, description: 'For runs: the person the run acts for, with its agent. With the run behind the item and its lead.' })
  by: ActivityAuthorDto;

  @ApiPropertyOptional({ type: CommentDto, description: 'For comments.' })
  comment?: CommentDto;

  @ApiPropertyOptional({ type: RunDto, description: 'For runs: the run as it is now, with its status, summary and changed files.' })
  run?: RunDto;

  @ApiPropertyOptional({ example: 4, description: 'For versions: the file version.' })
  version?: number;

  @ApiPropertyOptional({ type: Number, nullable: true, description: 'For versions that put the file back to an earlier one: that version.' })
  restoredFrom?: number | null;

  @ApiPropertyOptional({
    description: 'For versions a Fix with agent run saved (contracts/agent-runs.md, "Fix with agent"): the activity says "Fixed by Otterflo for Alex Morgan".',
  })
  fixed?: boolean;

  @ApiPropertyOptional({
    type: ChangeDto,
    isArray: true,
    nullable: true,
    description: 'For versions: what changed. Null for versions too old to compare; empty for the first version.',
  })
  changes?: ChangeDto[] | null;
}

export class CheckedFieldsDto {
  @ApiProperty({ type: String, nullable: true, example: 'MKT-12' })
  id: string | null;

  @ApiProperty({ example: 'Draft launch emails' })
  title: string;

  @ApiProperty({ enum: TASK_STATUSES, nullable: true })
  status: TaskStatus | null;

  @ApiProperty({ enum: TASK_PRIORITIES, nullable: true })
  priority: TaskPriority | null;

  @ApiProperty({ type: String, nullable: true, example: 'agent:claude-code', description: 'As written: "user:<id>" or "agent:<id>".' })
  assignee: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'user:u_8d2…', description: 'As written: "user:<id>".' })
  reviewer: string | null;

  @ApiProperty({ type: String, isArray: true })
  labels: string[];

  @ApiProperty({ type: String, nullable: true, example: '2026-12-04' })
  due: string | null;

  @ApiProperty({ type: String, nullable: true, example: '/Marketing/Projects/Spring launch/Social posts' })
  design: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'DEV-12', description: 'The parent task: the task whose run started this one\'s agent.' })
  parent: string | null;
}

export class CheckTaskResultDto {
  @ApiProperty({ description: 'Whether a file at the path is a task file. When it is not, the rest is null.' })
  task: boolean;

  @ApiProperty({ type: String, nullable: true, description: "Why the text wouldn't read as a valid task, in plain words, or null." })
  error: string | null;

  @ApiProperty({ type: Boolean, nullable: true, description: 'The text reads only by recovering a slip.' })
  recovered: boolean | null;

  @ApiProperty({ type: CheckedFieldsDto, nullable: true, description: 'What was read.' })
  fields: CheckedFieldsDto | null;
}

export class ReindexDto {
  @ApiProperty({ enum: ['started'] })
  status: 'started';
}
