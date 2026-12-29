import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { RUN_KINDS, RUN_STATUSES, type RunKind, type RunStatus } from '../../runs/lib/run-types.js';

export const REVIEW_FILTERS = ['open', 'handled', 'all'] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

/** Kinds of reviews a list can keep to. */
export const REVIEW_KINDS = ['routines'] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];

export class ListReviewsQueryDto {
  @ApiPropertyOptional({
    enum: REVIEW_FILTERS,
    default: 'all',
    description: '`open`: still to review ("Needs you"). `handled`: marked done, or every file kept or rewound. `all`: both.',
  })
  @IsOptional()
  @IsIn(REVIEW_FILTERS)
  status?: ReviewFilter;

  @ApiPropertyOptional({
    enum: REVIEW_KINDS,
    description:
      "`routines`: only routines' results someone was named to check (contracts/routines.md, \"Keeper\"), held by the caller, however many of their runs ended since. " +
      'Without it: every review, from the newest 500 of their runs.',
  })
  @IsOptional()
  @IsIn(REVIEW_KINDS)
  only?: ReviewKind;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    example: '2026-11-23T00:00:00.000Z',
    description: 'Only reviews handled at or after this time (open ones: whose run ended then), such as the start of today for Handled today.',
  })
  @IsOptional()
  @IsISO8601()
  since?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

/** `POST /v1/workspaces/:id/inbox/done`: some reviews, or every open one. */
export class MarkDoneDto {
  @ApiPropertyOptional({ type: String, isArray: true, format: 'uuid', maxItems: 200, description: 'Runs whose review the caller marks done.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  runIds?: string[];

  @ApiPropertyOptional({ description: 'Mark all done: every review still open.' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

export class MarkDoneResultDto {
  @ApiProperty({ type: String, isArray: true, format: 'uuid', description: 'The runs whose review this marked done (ones already done are left out).' })
  runIds: string[];
}

class ReviewAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

class ReviewLinesDto {
  @ApiProperty({ example: 42 })
  added: number;

  @ApiProperty({ example: 7 })
  removed: number;
}

export class InboxReviewDto {
  @ApiProperty({ format: 'uuid', description: 'The run whose changes these are.' })
  runId: string;

  @ApiProperty({ enum: RUN_KINDS })
  kind: RunKind;

  @ApiProperty({ type: String, nullable: true, example: 'DEV-31' })
  taskId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  chatId: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Draft launch emails',
    description: "Its chat's or task's title as it is now. Null: the chat has none yet, the task's file is gone, the caller can't open it (any more), or a fix run, which has neither.",
  })
  title?: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '/Marketing/Tasks/MKT-1 Draft launch emails.md',
    description: 'A fix run\'s file (`kind: "fix"`), which it has instead of a chat or a task. Null for other runs.',
  })
  path: string | null;

  @ApiProperty({ type: ReviewAgentDto })
  agent: ReviewAgentDto;

  @ApiProperty({ enum: RUN_STATUSES, description: "The run's status: `finished`, `failed` or `stopped`." })
  status: RunStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  finishedAt: Date;

  @ApiProperty({ example: 3, description: 'Files the run changed.' })
  files: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 2,
    description:
      "Of those, the ones the caller kept (at the run's version or a later one): \"Kept 2 of 3 files\". Null until the run's changes are counted, and for a run that changed no file.",
  })
  kept: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 0, description: 'The ones the caller rewound. Null until the changes are counted.' })
  rewound: number | null;

  @ApiProperty({
    type: ReviewLinesDto,
    nullable: true,
    description: 'Lines added and removed across the files the run changed. Null until counted, or when no file could be compared (not text, or too large).',
  })
  lines: ReviewLinesDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the caller marked it done (Mark all done included).' })
  doneAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the last of its files was kept or rewound, once every one has been.' })
  reviewedAt: Date | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When it left "Needs you": `doneAt` or `reviewedAt`, whichever came first. Null while it is open.',
  })
  handledAt: Date | null;

  @ApiProperty({
    type: () => ReviewRoutineDto,
    nullable: true,
    description: "For a routine's result the caller holds (contracts/routines.md, \"Keeper\"): the routine, its lane, the deadline and the backup. Null for every other review.",
  })
  routine: ReviewRoutineDto | null;
}

class ReviewPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;
}

export class ReviewRoutineDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Monday client report' })
  name: string;

  @ApiProperty({ type: String, nullable: true, example: 'Fernway', description: "The lane's name; null for a routine without lanes." })
  lane: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  dueAt: Date | null;

  @ApiProperty({ description: 'Its deadline passed before it was handled.' })
  late: boolean;

  @ApiProperty({ type: ReviewPersonDto })
  holder: ReviewPersonDto;

  @ApiProperty({ type: ReviewPersonDto, nullable: true, description: 'Who gets it at the deadline, while the keeper holds it.' })
  backup: ReviewPersonDto | null;
}
