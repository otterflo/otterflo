import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { COMMENT_BODY_MAX } from '../lib/comment-text.js';

export const COMMENT_STATUSES = ['open', 'resolved', 'all'] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];

export class CommentAnchorDto {
  @ApiProperty({ example: 'k3f9x2ab', description: "The artboard's id." })
  @IsString()
  @Matches(/^[a-z0-9]{8}$/, { message: 'anchor.artboard must be an artboard id: 8 lower-case letters or digits' })
  artboard: string;

  @ApiPropertyOptional({ example: 'a1b2c3', description: "The layer's id, when the pin is on a layer." })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]{6}$/, { message: 'anchor.oid must be a layer id: 6 lower-case letters or digits' })
  oid?: string;

  @ApiProperty({ example: 120, description: "The pin's position in px, from the layer's top-left corner (the artboard's without oid)." })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1_000_000)
  @Max(1_000_000)
  x: number;

  @ApiProperty({ example: 48 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1_000_000)
  @Max(1_000_000)
  y: number;
}

export class CreateCommentDto {
  @ApiProperty({
    example: 'Drop the mark lower so the button can breathe. <@agent:claude-code>',
    maxLength: COMMENT_BODY_MAX,
    description: 'Plain text. Mention people as <@user:ID> and agents as <@agent:ID>; an agent mention starts a chat run with that agent.',
  })
  @Trim()
  @IsString()
  @Length(1, COMMENT_BODY_MAX)
  body: string;

  @ApiPropertyOptional({ type: CommentAnchorDto, description: 'A pin on a design. Root comments on designs only.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => CommentAnchorDto)
  anchor?: CommentAnchorDto;

  @ApiPropertyOptional({ format: 'uuid', description: 'A reply: the comment it answers. Replies go on the thread\'s root.' })
  @IsOptional()
  @IsUUID()
  parentId?: string;
}

export class UpdateCommentDto {
  @ApiPropertyOptional({ maxLength: COMMENT_BODY_MAX, description: 'The new text. Authors only.' })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, COMMENT_BODY_MAX)
  body?: string;

  @ApiPropertyOptional({ description: 'Resolves (true) or reopens (false) the thread. Root comments only; anyone who can see the file.' })
  @IsOptional()
  @IsBoolean()
  resolved?: boolean;
}

export class ListCommentsQueryDto {
  @ApiPropertyOptional({ enum: COMMENT_STATUSES, default: 'open' })
  @IsOptional()
  @IsIn(COMMENT_STATUSES)
  status?: CommentStatus;
}

// --- responses -----------------------------------------------------------------------------

export class CommentPersonDto {
  @ApiProperty({ type: String, nullable: true, example: 'u_8d2…', description: 'Null when the account was deleted.' })
  id: string | null;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class CommentAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

export class CommentMentionDto {
  @ApiProperty({ enum: ['user', 'agent'] })
  type: 'user' | 'agent';

  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

export class CommentAnchorViewDto {
  @ApiProperty({ example: 'k3f9x2ab' })
  artboard: string;

  @ApiPropertyOptional({ example: 'a1b2c3' })
  oid?: string;

  @ApiProperty({ example: 120 })
  x: number;

  @ApiProperty({ example: 48 })
  y: number;
}

class CommentLeadDto {
  @ApiProperty({ type: CommentAgentDto, description: "The lead's agent: the run (or local agent) that started the one that wrote the comment." })
  agent: CommentAgentDto;
}

export class CommentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid', description: 'The file or design.' })
  nodeId: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "A reply's root comment." })
  parentId: string | null;

  @ApiProperty({ type: CommentAnchorViewDto, nullable: true, description: 'The pin. Null for a reply, or a comment on the whole file.' })
  anchor: CommentAnchorViewDto | null;

  @ApiProperty({ example: 'Drop the mark lower so the button can breathe.' })
  body: string;

  @ApiProperty({ type: CommentPersonDto, description: 'Who wrote it (the person an agent wrote it for).' })
  author: CommentPersonDto;

  @ApiProperty({ type: CommentAgentDto, nullable: true, description: 'The agent that wrote it for the person, if any.' })
  agent: CommentAgentDto | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The run whose token wrote it, else null: a person's, an API key's, a connected agent's, and comments from before runs were recorded on them.",
  })
  runId: string | null;

  @ApiProperty({
    type: CommentLeadDto,
    nullable: true,
    description:
      "Set when that run is an agent another run started (contracts/agent-swarms.md): its lead's agent, so screens say \"OpenCode, started by Claude Code for Alex Morgan\". Worked out when read.",
  })
  lead: CommentLeadDto | null;

  @ApiProperty({ type: CommentMentionDto, isArray: true })
  mentions: CommentMentionDto[];

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Root comments: when the thread was resolved.' })
  resolvedAt: Date | null;

  @ApiProperty({ type: CommentPersonDto, nullable: true })
  resolvedBy: CommentPersonDto | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The chat this comment's agent mention started. On a root: the chat the thread's latest agent mention started.",
  })
  chatId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  editedAt: Date | null;
}

export class CommentThreadDto {
  @ApiProperty({ type: CommentDto })
  root: CommentDto;

  @ApiProperty({ type: CommentDto, isArray: true, description: 'Oldest first.' })
  replies: CommentDto[];
}

export class CommentCountsDto {
  @ApiProperty({ example: 2 })
  open: number;

  @ApiProperty({ example: 1 })
  resolved: number;
}

export class CommentListDto {
  @ApiProperty({ type: CommentThreadDto, isArray: true, description: 'Latest activity first.' })
  threads: CommentThreadDto[];

  @ApiProperty({ type: CommentCountsDto, description: 'Every thread on the file, whatever status was asked for.' })
  counts: CommentCountsDto;
}
