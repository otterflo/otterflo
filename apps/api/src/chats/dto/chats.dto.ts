import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ModelRefDto } from '../../agent-settings/dto/agent-settings.dto.js';
import { Trim } from '../../common/dto/common.dto.js';
import { AGENT_ID_PATTERN } from '../../runs/lib/agents-catalog.js';
import { NAMED_WHERE, PERMISSION_MODES, type PermissionMode } from '../../runs/lib/run-types.js';
import { FOCUS_KINDS, type FocusKind } from '../../tasks/lib/chat-focus.js';
import { EFFORTS, type Effort } from '../../runs/lib/effort.js';
import { CHAT_MEMBER_ACCESS, type ChatMemberAccess } from '../entities/chat-member.entity.js';
import { MESSAGE_DELIVERIES, MESSAGE_ROLES, type MessageDelivery, type MessageRole } from '../entities/chat-message.entity.js';
import { MESSAGE_RATINGS, type MessageRating } from '../lib/message-ratings.js';
import { MessageAboutDto, MessageAboutInputDto } from './message-about.dto.js';

/** The most messages one page holds, and the page's size when `limit` is left out. */
export const MESSAGES_PAGE = 200;

/** A person's access to a chat: `owner` (they started it), or `reply` or `view` (it is shared with them). */
export const CHAT_ACCESS = ['owner', ...CHAT_MEMBER_ACCESS] as const;
export type ChatAccessDto = (typeof CHAT_ACCESS)[number];

const FOCUS_ID_DESCRIPTION =
  "The team or project the chat works within, by its folder's node id in the storage service: a team you're in (`rootId` in GET /v1/workspaces/{id}/teams), " +
  "or a project you can open (`nodeId` in GET /v1/workspaces/{id}/projects); 400 otherwise. " +
  "The chat's runs work from that folder, with its context (contracts/product-api.md, \"A chat's focus\").";

export class CreateChatDto {
  @ApiPropertyOptional({ example: 'Launch plan', maxLength: 200 })
  @IsOptional()
  @Trim()
  @IsString()
  @Length(1, 200)
  title?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: FOCUS_ID_DESCRIPTION })
  @IsOptional()
  @IsUUID()
  focusId?: string | null;
}

/** `PATCH /v1/chats/:chatId`: `title`, `focusId`, or both. */
export class UpdateChatDto {
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Launch plan', maxLength: 200, description: 'The new title; null clears it (the UI shows "New chat").' })
  @Trim()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @Length(1, 200)
  title?: string | null;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: `${FOCUS_ID_DESCRIPTION} null: the whole workspace.` })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  focusId?: string | null;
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

  @ApiPropertyOptional({
    type: ModelRefDto,
    description:
      "Default: the workspace's default model. Auto (`{ provider: \"auto\", id: \"auto\" }`): the built-in agent picks the model for each request (contracts/model-routing.md).",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ModelRefDto)
  model?: ModelRefDto;

  @ApiPropertyOptional({
    enum: EFFORTS,
    description:
      'How hard the agent works on this message (contracts/model-routing.md, "Effort"). The chat keeps it for later messages. Default: the chat\'s last, else your default, else the workspace\'s, else medium.',
  })
  @IsOptional()
  @IsIn(EFFORTS)
  effort?: Effort;

  @ApiPropertyOptional({
    type: String,
    example: 'runner:3f8e1c2a-0000-4000-8000-000000000001',
    description:
      "A remote runner (`runner:<id>`) or your own Mac (`mac:<id>`, Claude Code only) for this message's run (contracts/remote-runners.md). The chat keeps the agent, not where.",
  })
  @IsOptional()
  @Matches(NAMED_WHERE, { message: 'agent.where must be auto, cloud, runner:<runnerId>, mac:<runnerId> or server:<runnerId>' })
  where?: `runner:${string}` | `mac:${string}`;

  @ApiPropertyOptional({
    description:
      "Let this message's run read your own My files, read-only (contracts/product-api.md, \"Runs and My files\"). " +
      'Attaching a file from My files does it too. In a chat shared with others, what the run finds there is hidden from them.',
  })
  @IsOptional()
  @IsBoolean()
  myFiles?: boolean;

  @ApiPropertyOptional({
    description:
      'Plan first for this message\'s run (contracts/agent-runs.md, "Plan first"): the agent researches without changing anything, proposes a plan, and carries it out once you approve it. ' +
      "Not on a person's own Mac, server or cloud machine (400).",
  })
  @IsOptional()
  @IsBoolean()
  planFirst?: boolean;

  @ApiPropertyOptional({
    enum: PERMISSION_MODES,
    description:
      '`ask`: every tool that changes something asks you first, for this message\'s run (contracts/agent-runs.md, "Ask"); reads keep their rules and Off stays off. ' +
      'Left out: Auto, the default. With planFirst, it applies once you approve the plan. Runs on every place a run can go.',
  })
  @IsOptional()
  @IsIn(PERMISSION_MODES)
  permissionMode?: PermissionMode;
}

export class CreateMessageDto {
  @ApiProperty({ example: 'Summarize /Marketing/plan.md', maxLength: 100_000 })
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
    type: MessageAboutInputDto,
    description:
      'What the message is about: the thing in view, or the part of it you pointed at (contracts/product-api.md, "What a message is about"). ' +
      'The agent that answers is told, and a file, task or project is attached too.',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => MessageAboutInputDto)
  about?: MessageAboutInputDto;

  @ApiPropertyOptional({
    type: MessageAgentDto,
    description: 'Starts a run with this agent. Without it, the chat\'s agent (or the workspace\'s default agent) answers, if there is one.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => MessageAgentDto)
  agent?: MessageAgentDto;
}

/** `POST /v1/chats/:chatId/messages`. */
export class PostMessageDto extends CreateMessageDto {
  @ApiPropertyOptional({
    enum: [false],
    description:
      'Only `false`: a message for the people in the chat, which no agent answers. It is saved and nothing starts, also while an agent works; ' +
      'the chat\'s next run reads it as it reads what everyone wrote. Not with `agent`. Leave it out and the chat\'s agent answers, if there is one.',
  })
  @ValidateIf((body: PostMessageDto) => body.answer !== undefined)
  @IsIn([false], { message: 'answer can only be false: leave it out for an agent to answer' })
  answer?: false;
}

/**
 * `POST /v1/runs/:runId/messages`: a message to an agent while it works (contracts/agent-runs.md,
 * "Messages while a run works"), with what `POST /v1/chats/:chatId/messages` takes.
 */
export class SendRunMessageDto extends CreateMessageDto {
  @ApiProperty({
    enum: MESSAGE_DELIVERIES,
    description:
      '`steer`: it reaches the agent after its current step, and the agent adjusts. `follow_up`: it runs after the current work finishes. ' +
      "Either way the run goes on. When the run has ended, the message goes as the chat's next message.",
  })
  @IsIn(MESSAGE_DELIVERIES)
  delivery: MessageDelivery;
}

/** `GET /v1/workspaces/:id/chats`: with `file`, only the chats that used that file. */
export class ListChatsQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'A file: only chats with a message that attached it or, while the caller can open it, is about it, or a run that changed it (by `path`).',
  })
  @IsOptional()
  @IsUUID()
  file?: string;

  @ApiPropertyOptional({ description: "The file's workspace path, such as /Marketing/plan.md, to match runs' changed files." })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  path?: string;

  @ApiPropertyOptional({
    enum: ['true', 'false'],
    description: "`true`: only the chats the caller archived, most recently archived first. Default `false`: the others, pinned ones first.",
  })
  @IsOptional()
  @IsIn(['true', 'false'], { message: 'archived must be true or false.' })
  archived?: 'true' | 'false';
}

/** `GET /v1/chats/:chatId/messages`: a page of the newest messages, oldest first. */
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
    maximum: MESSAGES_PAGE,
    default: MESSAGES_PAGE,
    description: 'At most this many messages: the newest ones (before `before`), still oldest first. Default 200.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description: "Only this run's messages: the ones it was started with or sent, and its agent's. Pages and hides as without it; a run of another chat has none here.",
  })
  @IsOptional()
  @IsUUID()
  run?: string;
}

export class ChatActiveRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['queued', 'running', 'waiting_approval', 'waiting_helpers'] })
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

  @ApiProperty({ enum: EFFORTS, nullable: true, description: "The effort the last message that named one picked; the chat's runs keep it. Null: none picked here." })
  effort: Effort | null;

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

  @ApiProperty({
    enum: CHAT_ACCESS,
    description: "The caller's access: `owner` (they started the chat), or `reply` or `view` (it is shared with them). See contracts/chat-sharing.md.",
  })
  access: ChatAccessDto;

  @ApiProperty({ example: 2, description: 'How many people the chat is shared with, not counting its creator.' })
  memberCount: number;

  @ApiProperty({ description: 'The caller pinned it: it sits at the top of their chat lists. Their own, not seen by others.' })
  pinned: boolean;

  @ApiProperty({ description: "The caller archived it: it is out of their chat lists (listed with `archived=true`). Their own, not seen by others." })
  archived: boolean;

  @ApiProperty({ description: "The caller may delete it for everyone: its creator, or an owner or admin of its workspace." })
  canDelete: boolean;

  @ApiProperty({
    type: () => ChatFocusDto,
    nullable: true,
    description:
      "The team or project the chat works within (contracts/product-api.md, \"A chat's focus\"), as it is now (a move follows the folder). " +
      'Null: the whole workspace, or a focus that is gone or that the caller may not have.',
  })
  focus: ChatFocusDto | null;

  @ApiProperty({
    type: () => ChatLeadDto,
    nullable: true,
    description:
      'A standing lead (contracts/agent-swarms.md, "A lead that stays"): a chat whose runs started agents or kept a plan file. ' +
      "Null for any other chat. Its state follows from it and `activeRun`: Needs you, then Waiting on, Working, Idle.",
  })
  lead: ChatLeadDto | null;
}

export class ChatFocusDto {
  @ApiProperty({ enum: FOCUS_KINDS, description: '`team`: a team folder. `project`: a folder with a project.md.' })
  kind: FocusKind;

  @ApiProperty({ format: 'uuid', description: "Its folder, by its node id in the storage service: a team's `rootId`, a project's `nodeId`." })
  id: string;

  @ApiProperty({ example: 'Spring launch', description: "The team's name, or the project's (its folder's)." })
  name: string;

  @ApiProperty({ example: '/Marketing/Projects/Spring launch' })
  path: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'The team: the team itself, or the one whose folder holds the project.' })
  teamId: string | null;
}

export class ChatLeadDto {
  @ApiProperty({ type: String, nullable: true, example: '/Private/plans/Spring launch (4c1f0a2e-6b1d-4f3a-9e2b-7c8d9e0f1a2b).md', description: "Its plan file, the chat's own (named by its id), once its lead wrote it." })
  plan: string | null;

  @ApiProperty({ example: 2, description: 'Agents its runs started that are going now.' })
  going: number;

  @ApiProperty({ example: 5, description: 'Agents its runs started, in all.' })
  total: number;

  @ApiProperty({ example: 1, description: "Cards waiting for the caller: its runs' and its agents'." })
  needsYou: number;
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

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

class MessageModelDto {
  @ApiProperty({ example: 'anthropic' })
  provider: string;

  @ApiProperty({ example: 'claude-opus-5-5' })
  id: string;
}

class MessageReportTaskDto {
  @ApiProperty({ example: 'DEV-13' })
  id: string;

  @ApiProperty({ example: 'Pricing table component' })
  title: string;

  @ApiProperty({ example: 'Engineering' })
  team: string;
}

/**
 * A report of an agent a chat run started (contracts/agent-swarms.md, "A lead that stays"): which
 * agent, which of its runs, and how that run ended. A reader it is hidden from gets `{ hidden, team }`.
 */
class MessageReportDto {
  @ApiPropertyOptional({ example: 'DEV-13', description: "The agent's handle: its task's ID." })
  helper?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The run this reports on: one report per run of the agent.' })
  runId?: string;

  @ApiPropertyOptional({ enum: ['finished', 'failed', 'stopped'] })
  status?: 'finished' | 'failed' | 'stopped';

  @ApiPropertyOptional({ type: MessageReportTaskDto })
  task?: MessageReportTaskDto;

  @ApiPropertyOptional({ enum: [true], description: "Set when the report is hidden from the caller: they couldn't see the agent's task, or open what its run used." })
  hidden?: true;

  @ApiPropertyOptional({ example: 'Sales', description: "For a hidden report: the agent's team, all that shows of it." })
  team?: string;
}

/** An attachment as the reader sees it: `{ nodeId }`, or `{ hidden: true, name }` when they can't open its folder. */
/** A chat file: one pasted or dropped into the chat, in its own private root (contracts/product-api.md). */
export class ChatFileDto {
  @ApiProperty({ example: 'Pasted image 2026-11-30 at 18.42.07.png' })
  name: string;

  @ApiProperty({ type: Number, nullable: true, example: 48213 })
  size: number | null;

  @ApiProperty({ type: String, nullable: true, example: 'image/png' })
  mediaType: string | null;
}

/** `POST /v1/chats/:chatId/files-token`: a storage token naming only the chat's files root. */
export class ChatFilesTokenDto {
  @ApiProperty()
  token: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;

  @ApiProperty({ example: 'https://files.otterflo.com' })
  storageUrl: string;

  @ApiProperty({ format: 'uuid', description: "The chat's files root: upload into it as the parent." })
  rootId: string;

  @ApiProperty({ description: "Whether the token can add files (the chat's creator and reply members)." })
  write: boolean;
}

/** A chat in From chats (contracts/product-api.md, "From chats"): one folder of the view. */
export class FromChatsChatDto {
  @ApiProperty({ format: 'uuid' })
  chatId: string;

  @ApiProperty({ type: String, nullable: true, example: 'Launch plan' })
  title: string | null;

  @ApiProperty({ example: 'Launch plan (2)', description: "The folder's name: the title, \"New chat\" without one, numbered when titles repeat." })
  folderName: string;

  @ApiProperty({ format: 'uuid', description: "The chat's files root." })
  rootId: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt: string;

  @ApiProperty({ description: 'Whether the token names this chat\'s root (the 100 newest); open an older one with its own files token.' })
  inToken: boolean;
}

/** `POST /v1/workspaces/:id/from-chats-token`: the chats with files the caller reads, and a read-only token for their roots. */
export class FromChatsTokenDto {
  @ApiProperty()
  token: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;

  @ApiProperty({ example: 'https://files.otterflo.com' })
  storageUrl: string;

  @ApiProperty({ type: FromChatsChatDto, isArray: true, description: 'Newest first.' })
  chats: FromChatsChatDto[];
}

export class MessageAttachmentDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Left out when the attachment is hidden from the caller.' })
  nodeId?: string;

  @ApiPropertyOptional({ type: ChatFileDto, description: "Set when it is a chat file: read it with the chat's files token." })
  chatFile?: ChatFileDto;

  @ApiPropertyOptional({ type: ChatFileDto, description: "Set for its author when it is a file from their own My files; hidden from every other reader." })
  myFile?: ChatFileDto;

  @ApiPropertyOptional({ enum: [true], description: "Set when the caller can't open the attachment's folder." })
  hidden?: true;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Finance',
    description: 'For a hidden attachment: the folder it is in. Null for one attached before chats could be shared.',
  })
  name?: string | null;
}

export class MessageDeliveryDto {
  @ApiProperty({ enum: MESSAGE_DELIVERIES, description: '`steer`: after the agent\'s current step. `follow_up`: after its current work.' })
  mode: MessageDelivery;

  @ApiProperty({
    enum: ['queued', 'delivered'],
    description: "`queued`: the agent doesn't have it yet, and its sender can remove it. `delivered`: the agent has it, or it started the chat's next run.",
  })
  state: 'queued' | 'delivered';
}

export class MessageDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  chatId: string;

  @ApiProperty({ enum: MESSAGE_ROLES })
  role: MessageRole;

  @ApiProperty({
    description:
      "Empty when an agent's message is hidden from the caller (`hidden`). For a message no agent wrote, one line that says what it was: " +
      "GitHub's news about a pull request, an event that started a routine, or something hidden, for the answer to an agent's card, " +
      'for what Otterflo is asked to fix in a repo and for what a comment asks an agent.',
  })
  content: string;

  @ApiPropertyOptional({
    enum: [true],
    description:
      "An agent's message whose run used a folder the caller can't open, looked at a data source as an audience the caller may not see as, " +
      "or used an app account the caller couldn't use: `content` is empty, `sources` names the folders and `dataSources` the data sources " +
      '(both present; either may be empty), and `plugins` the accounts when one hides it. ' +
      "Also a message no agent wrote about a repo, a file or changes in a folder the caller can't open, an event of an app account they couldn't use, " +
      'or the answer to a card that is hidden from them.',
  })
  hidden?: true;

  @ApiPropertyOptional({ type: String, isArray: true, example: ['Finance'], description: 'For a hidden message: the folders it came from.' })
  sources?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    example: ['Larkspur'],
    description: 'For a hidden message: the data sources it came from ("a deleted data source" for one that is gone).',
  })
  dataSources?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    example: ['hello@acme.example'],
    description: 'For a message hidden by app accounts the caller couldn\'t use: their handles ("a removed account" for one that is gone).',
  })
  plugins?: string[];

  @ApiProperty({
    type: MessageAttachmentDto,
    isArray: true,
    description: "The files and folders attached, with the file the message is about among them (`about.nodeId`); that one is left out for a reader who can't open it.",
  })
  attachments: MessageAttachmentDto[];

  @ApiProperty({
    type: MessageAboutDto,
    nullable: true,
    description:
      'What the message is about: `{ kind, id, name, nodeId, parts }`, or `{ hidden: true }` alone when the caller can\'t open it now ' +
      '(contracts/product-api.md, "What a message is about"). Null when it doesn\'t say, and on every agent\'s message.',
  })
  about: MessageAboutDto | null;

  @ApiProperty({ type: MessageAuthorDto })
  author: MessageAuthorDto;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The run this message started (a person's message) or came from (an agent's). Follow it with GET /v1/runs/{runId}/events.",
  })
  runId: string | null;

  @ApiProperty({
    type: String,
    enum: ['post', 'final_answer', 'legacy', 'report'],
    nullable: true,
    description:
      "How an agent's message came to be: `post` (posted with post_message), `final_answer` (its run posted nothing, so its last words " +
      'were posted for it), `legacy` (saved as the run went, the old way) or `report` (an agent a chat run started, reporting how its run ' +
      'ended: `report`). Null for a person\'s message. contracts/agent-runs.md, "Posts and the session".',
  })
  source: 'post' | 'final_answer' | 'legacy' | 'report' | null;

  @ApiProperty({ type: MessageModelDto, nullable: true, description: 'For a post, a final answer or a report: the model of the run that wrote it.' })
  model: MessageModelDto | null;

  @ApiProperty({
    type: MessageReportDto,
    nullable: true,
    description:
      "A report's agent, its run and how that run ended (`runId` is the lead's; `author` the lead's person with the agent that ran). " +
      "A reader who couldn't see that agent's task, or open what its run used, gets `{ hidden: true, team }`. Null on every other message.",
  })
  report: MessageReportDto | null;

  @ApiProperty({
    type: MessageDeliveryDto,
    nullable: true,
    description:
      "A person's message sent while an agent worked: how it goes to the agent and whether the agent has it yet " +
      '(contracts/agent-runs.md, "Messages while a run works"). Null on every other message.',
  })
  delivery: MessageDeliveryDto | null;

  @ApiPropertyOptional({
    type: String,
    enum: MESSAGE_RATINGS,
    nullable: true,
    description:
      "On an agent's message in a page of the chat's messages: the caller's own rating of it, `up` (Good answer) or `down` (Bad answer), " +
      'null when they gave none or it is hidden from them (contracts/product-api.md, "Rating an answer"). Left out of every other message.',
  })
  myRating?: MessageRating | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: "When it entered the conversation: for a message sent while an agent worked, when it was sent, then when the agent got it.",
  })
  createdAt: Date;
}

// --- sharing (contracts/chat-sharing.md) -----------------------------------------------------

export class ChatPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;
}

class ChatAdderDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class ChatMemberDto extends ChatPersonDto {
  @ApiProperty({ enum: CHAT_MEMBER_ACCESS, description: '`view` reads the chat; `reply` also posts in it.' })
  access: ChatMemberAccess;

  @ApiProperty({ type: ChatAdderDto, nullable: true, description: 'Who shared the chat with them. Null once that person is deleted.' })
  addedBy: ChatAdderDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  addedAt: Date;
}

export class ChatMembersDto {
  @ApiProperty({ type: ChatPersonDto, description: 'The person who started the chat. They own it, and are not one of `members`.' })
  creator: ChatPersonDto;

  @ApiProperty({ type: ChatMemberDto, isArray: true, description: 'The people the chat is shared with, in the order they were added.' })
  members: ChatMemberDto[];
}

export class ShareChatPersonDto {
  @ApiProperty({ format: 'uuid', description: 'A member of the chat\'s workspace.' })
  @IsUUID()
  userId: string;

  @ApiProperty({ enum: CHAT_MEMBER_ACCESS })
  @IsIn(CHAT_MEMBER_ACCESS)
  access: ChatMemberAccess;
}

/** `PUT /v1/chats/:chatId/members`. */
export class PutChatMembersDto {
  @ApiProperty({ type: ShareChatPersonDto, isArray: true, maxItems: 100, description: 'People to add, or whose access changes. People not listed stay as they are.' })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ShareChatPersonDto)
  people: ShareChatPersonDto[];
}

/** `POST /v1/chats/:chatId/share-check`. */
export class ShareCheckDto {
  @ApiProperty({ type: String, isArray: true, format: 'uuid', minItems: 1, maxItems: 100, description: 'Members of the chat\'s workspace.' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  userIds: string[];
}

class ShareCheckFolderDto {
  @ApiProperty({ format: 'uuid', description: 'The folder\'s share root.' })
  rootId: string;

  @ApiProperty({ example: 'Finance' })
  name: string;

  @ApiProperty({ example: 3, description: 'How many of the chat\'s attachments, things its messages are about, steps and agent messages used it, and will be hidden.' })
  items: number;
}

class ShareCheckDataSourceDto {
  @ApiProperty({ format: 'uuid' })
  sourceId: string;

  @ApiProperty({ example: 'Larkspur', description: 'Its name, or "a deleted data source".' })
  name: string;

  @ApiProperty({ example: 2, description: 'How many of the chat\'s steps, things its messages are about and agent messages looked at it as an audience they may not see as, and will be hidden.' })
  items: number;
}

class ShareCheckPluginDto {
  @ApiProperty({ format: 'uuid' })
  accountId: string;

  @ApiProperty({ example: 'hello@acme.example', description: 'Its handle, or "a removed account".' })
  name: string;

  @ApiProperty({ example: 2, description: 'How many of the chat\'s steps, approval cards, things its messages are about and agent messages used it, and will be hidden.' })
  items: number;
}

class ShareCheckPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ type: ShareCheckFolderDto, isArray: true, description: 'Folders the chat used that they can\'t open. Empty: they will see everything.' })
  hidden: ShareCheckFolderDto[];

  @ApiProperty({
    type: ShareCheckDataSourceDto,
    isArray: true,
    description: 'Data sources the chat\'s agents looked at as an audience they may not see as. Empty, with `hidden` empty: they will see everything.',
  })
  dataSources: ShareCheckDataSourceDto[];

  @ApiProperty({
    type: ShareCheckPluginDto,
    isArray: true,
    description: 'App accounts the chat\'s agents used that they couldn\'t use (contracts/chat-sharing.md, "Plugins").',
  })
  plugins: ShareCheckPluginDto[];
}

export class ShareCheckResultDto {
  @ApiProperty({ type: ShareCheckPersonDto, isArray: true })
  people: ShareCheckPersonDto[];
}
