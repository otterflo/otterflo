import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { MAX_QUERY_CHARS } from '../lib/query.js';
import { RESULT_KINDS } from '../lib/scope.js';
import { DEFAULT_RESULTS, MAX_RESULTS } from '../services/search-query.service.js';

const KIND_LIST = new RegExp(`^(${RESULT_KINDS.join('|')})(,(${RESULT_KINDS.join('|')}))*$`);

export class SearchQueryDto {
  @ApiProperty({
    example: 'launch pl',
    maxLength: MAX_QUERY_CHARS,
    description: 'Words, each matched as the start of a word; "quoted phrases"; punctuation inside a word ties its pieces (plan.md, MKT-12).',
  })
  @IsString()
  @Length(1, MAX_QUERY_CHARS)
  q: string;

  @ApiPropertyOptional({ example: 'file,task', description: '`file`, `task` or `chat`, or several separated by commas. Default: all.' })
  @IsOptional()
  @Matches(KIND_LIST, { message: 'kind is file, task or chat, or several separated by commas' })
  kind?: string;

  @ApiPropertyOptional({ format: 'uuid', description: "A team id: only files and tasks in the team's folder, and no chats." })
  @IsOptional()
  @IsUUID()
  team?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_RESULTS, default: DEFAULT_RESULTS })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_RESULTS)
  limit?: number;

  @ApiPropertyOptional({ description: '`nextCursor` of the page before.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  cursor?: string;
}

export class SnippetPartDto {
  @ApiProperty({ example: 'launch' })
  text: string;

  @ApiPropertyOptional({ enum: [true], description: 'Set on the words that matched.' })
  hit?: true;
}

export class SearchResultDto {
  @ApiProperty({ enum: RESULT_KINDS })
  kind: 'file' | 'task' | 'chat';

  @ApiProperty({ type: String, nullable: true, description: "A file's name, a task's or chat's title (null: a chat without one)." })
  title: string | null;

  @ApiProperty({ type: String, nullable: true, example: '/Marketing/plan.md', description: 'Files and tasks.' })
  path: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: "The file's node (files and tasks)." })
  nodeId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'MKT-12', description: 'Tasks: the readable ID, or null for a file without one.' })
  taskId: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  chatId: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Chats: the message the best hit is in.' })
  messageId: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Tasks: the comment the best hit is in.' })
  commentId: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: "The team whose folder it is in (files and tasks)." })
  teamId: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'todo', description: "Tasks: the status on the board." })
  status: string | null;

  @ApiProperty({ enum: ['name', 'path', 'content', 'title', 'description', 'comment', 'message'] })
  matchedIn: string;

  @ApiProperty({ type: SnippetPartDto, isArray: true, description: 'Plain text in parts; render as text, never as HTML.' })
  snippet: SnippetPartDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class SearchResponseDto {
  @ApiProperty({ type: SearchResultDto, isArray: true })
  results: SearchResultDto[];

  @ApiProperty({ type: String, nullable: true, description: 'Pass as `cursor` for the next page; null on the last.' })
  nextCursor: string | null;
}

export class SearchReindexDto {
  @ApiProperty({ enum: ['started'] })
  status: 'started';
}
