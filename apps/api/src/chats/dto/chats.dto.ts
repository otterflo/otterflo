import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ModelRefDto } from '../../agent-settings/dto/agent-settings.dto.js';
import { Trim } from '../../common/dto/common.dto.js';
import { AGENT_ID_PATTERN } from '../../runs/lib/agents-catalog.js';
import { MESSAGE_ROLES, type MessageRole } from '../entities/chat-message.entity.js';

export class CreateChatDto {
  @ApiPropertyOptional({ example: 'Launch plan', maxLength: 200 })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 200)
  title?: string;
}

export class AttachmentDto {
  @ApiProperty({ format: 'uuid', description: 'A file or folder in the storage service.' })
  @IsUUID()
  nodeId: string;
}

export class MessageAgentDto {
  @ApiProperty({
    example: 'otterflo',
    description: 'The agent that answers: an enabled agent id (GET /v1/workspaces/{id}/agent-settings lists them). The chat keeps it for later messages.',
  })
  @IsString()
  @Matches(AGENT_ID_PATTERN, { message: 'agent.id must be an agent id such as otterflo' })
  id: string;

  @ApiPropertyOptional({ type: ModelRefDto, description: "Default: the workspace's default model." })
  @IsOptional()
  @ValidateNested()
  @Type(() => ModelRefDto)
  model?: ModelRefDto;
}

export class CreateMessageDto {
  @ApiProperty({ example: 'Summarise /Marketing/plan.md', maxLength: 100_000 })
  @IsString()
  @MaxLength(100_000)
  @Matches(/\S/, { message: 'content must not be empty' })
  content: string;

  @ApiPropertyOptional({ type: AttachmentDto, isArray: true, maxItems: 20 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AttachmentDto)
  attachments?: AttachmentDto[];

  @ApiPropertyOptional({
    type: MessageAgentDto,
    description: 'Starts a run with this agent. Without it, the chat\'s agent (or the workspace\'s default agent) answers, if there is one.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => MessageAgentDto)
  agent?: MessageAgentDto;
}

/** `GET /v1/chats/:chatId/messages`: without either, every message, oldest first. */
export class ListMessagesQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'A message id: only the messages before it. Page back with the id of the oldest message you have.',
  })
  @IsOptional()
  @IsUUID()
  before?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 200,
    description: 'At most this many messages: the newest ones (before `before`), still oldest first. Default 50 with `before`.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class ChatActiveRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['queued', 'running', 'waiting_approval'] })
  status: string;
}

export class ChatDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ type: String, nullable: true, example: 'Launch plan', description: 'Null until set; the UI shows "New chat".' })
  title: string | null;

  @ApiProperty({ format: 'uuid', description: 'The person who started the chat.' })
  createdBy: string;

  @ApiProperty({ type: String, nullable: true, example: 'otterflo', description: "The agent that answers here: the last one a message named. Null: the workspace's default agent, if any." })
  agentId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', description: 'Moves forward with every message.' })
  updatedAt: Date;

  @ApiProperty({
    type: ChatActiveRunDto,
    nullable: true,
    description: "The chat's run that is still going (queued, running or waiting for an approval), or null.",
  })
  activeRun: ChatActiveRunDto | null;
}

class AgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

class MessageAuthorDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  userId: string | null;

  @ApiProperty({ type: AgentDto, nullable: true, description: 'Set when an agent wrote the message for the person.' })
  agent: AgentDto | null;

  @ApiProperty({ example: 'Priya Shah' })
  name: string;
}

export class MessageDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  chatId: string;

  @ApiProperty({ enum: MESSAGE_ROLES })
  role: MessageRole;

  @ApiProperty()
  content: string;

  @ApiProperty({ type: AttachmentDto, isArray: true })
  attachments: AttachmentDto[];

  @ApiProperty({ type: MessageAuthorDto })
  author: MessageAuthorDto;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The run this message started (a person's message) or came from (an agent's). Follow it with GET /v1/runs/{runId}/events.",
  })
  runId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}
