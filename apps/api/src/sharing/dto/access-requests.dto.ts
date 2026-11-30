import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { CHAT_MEMBER_ACCESS, type ChatMemberAccess } from '../../chats/entities/chat-member.entity.js';
import { Trim } from '../../common/dto/common.dto.js';
import { ACCESS_REQUEST_STATUSES, type AccessRequestStatus, NOTE_MAX_LENGTH, NOTE_PATTERN, NOTE_PATTERN_MESSAGE } from '../lib/access-requests.js';

const NOTE_DESCRIPTION = `Optional, at most ${NOTE_MAX_LENGTH} characters, one line: no newlines, tabs, control characters or bidirectional controls.`;

/** `POST /v1/chats/:chatId/access-requests`. */
export class CreateAccessRequestDto {
  @ApiProperty({ enum: CHAT_MEMBER_ACCESS, description: '`view` to read the chat; `reply` to post in it too.' })
  @IsIn(CHAT_MEMBER_ACCESS)
  access: ChatMemberAccess;

  @ApiPropertyOptional({ example: 'I am picking up the Q4 review from Alex.', maxLength: NOTE_MAX_LENGTH, description: NOTE_DESCRIPTION })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(NOTE_MAX_LENGTH)
  @Matches(NOTE_PATTERN, { message: NOTE_PATTERN_MESSAGE })
  note?: string;
}

/** `POST /v1/chats/:chatId/access-requests/:requestId/approve`. */
export class ApproveAccessRequestDto {
  @ApiPropertyOptional({
    enum: CHAT_MEMBER_ACCESS,
    description: 'What to give: the requested access (the default) or lower. More than was requested answers 400.',
  })
  @IsOptional()
  @IsIn(CHAT_MEMBER_ACCESS)
  access?: ChatMemberAccess;
}

/** `POST /v1/chats/:chatId/access-requests/:requestId/deny`. */
export class DenyAccessRequestDto {
  @ApiPropertyOptional({ example: 'This one has payroll in it.', maxLength: NOTE_MAX_LENGTH, description: `Sent to the requester. ${NOTE_DESCRIPTION}` })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(NOTE_MAX_LENGTH)
  @Matches(NOTE_PATTERN, { message: NOTE_PATTERN_MESSAGE })
  note?: string;
}

class AccessRequestPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;
}

class AccessRequestAnswererDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class AccessRequestDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  chatId: string;

  @ApiProperty({ type: AccessRequestPersonDto })
  requester: AccessRequestPersonDto;

  @ApiProperty({ enum: CHAT_MEMBER_ACCESS, description: 'What they asked for.' })
  access: ChatMemberAccess;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ enum: ACCESS_REQUEST_STATUSES, description: '`expired` once past `expiresAt` without an answer.' })
  status: AccessRequestStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', description: '7 days after it was made.' })
  expiresAt: Date;

  @ApiProperty({ type: AccessRequestAnswererDto, nullable: true, description: 'Who approved or denied it. Null until then, and once that person is deleted.' })
  answeredBy: AccessRequestAnswererDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When it was approved, denied or withdrawn.' })
  answeredAt: Date | null;

  @ApiProperty({ enum: CHAT_MEMBER_ACCESS, nullable: true, description: 'What an approval gave: the requested access or lower.' })
  grantedAccess: ChatMemberAccess | null;

  @ApiProperty({ type: String, nullable: true, description: 'The note sent with a denial.' })
  answerNote: string | null;
}

// --- the Inbox (contracts/product-api.md, "Inbox") -------------------------------------------

export const ACCESS_INBOX_KINDS = ['access_request', 'access_denied'] as const;
export type AccessInboxKind = (typeof ACCESS_INBOX_KINDS)[number];

export const ACCESS_INBOX_FILTERS = ['open', 'handled', 'all'] as const;
export type AccessInboxFilter = (typeof ACCESS_INBOX_FILTERS)[number];

export class ListAccessInboxQueryDto {
  @ApiPropertyOptional({
    enum: ACCESS_INBOX_FILTERS,
    default: 'all',
    description: '`open`: Needs you (requests to answer, denials not marked done). `handled`: requests the caller answered, denials marked done. `all`: both.',
  })
  @IsOptional()
  @IsIn(ACCESS_INBOX_FILTERS)
  status?: AccessInboxFilter;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    example: '2026-11-23T00:00:00.000Z',
    description: 'Only items handled at or after this time (open ones: asked, or denied, then).',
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

/** `POST /v1/workspaces/:id/inbox/access-requests/done`: some denials, or every one still open. */
export class MarkAccessDoneDto {
  @ApiPropertyOptional({ type: String, isArray: true, format: 'uuid', maxItems: 200, description: 'Denied requests of the caller\'s to mark done.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  requestIds?: string[];

  @ApiPropertyOptional({ description: 'Every denial still open.' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

export class MarkAccessDoneResultDto {
  @ApiProperty({ type: String, isArray: true, format: 'uuid', description: 'The requests this marked done (ones done already are left out).' })
  requestIds: string[];
}

class AccessInboxChatDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, nullable: true, description: "Shown to the chat's creator only: null for owners and admins answering for a creator who left, and for requesters." })
  title: string | null;

  @ApiProperty({ type: AccessRequestAnswererDto, description: 'Who started the chat.' })
  creator: AccessRequestAnswererDto;
}

export class InboxAccessRequestDto {
  @ApiProperty({ enum: ACCESS_INBOX_KINDS, description: '`access_request`: someone asks the caller for access. `access_denied`: a request of the caller\'s was denied.' })
  kind: AccessInboxKind;

  @ApiProperty({ type: AccessRequestDto })
  request: AccessRequestDto;

  @ApiProperty({ type: AccessInboxChatDto })
  chat: AccessInboxChatDto;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When it left Needs you: `access_request`, when the caller answered it; `access_denied`, when they marked it done. Null while open.',
  })
  handledAt: Date | null;
}
