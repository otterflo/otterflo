import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import {
  ChatDto,
  ChatFilesTokenDto,
  FromChatsTokenDto,
  ChatMembersDto,
  CreateChatDto,
  ListChatsQueryDto,
  ListMessagesQueryDto,
  MessageDto,
  PostMessageDto,
  PutChatMembersDto,
  ShareCheckDto,
  ShareCheckResultDto,
  UpdateChatDto,
} from '../dto/chats.dto.js';
import { MessageRatingDto, RateMessageDto } from '../dto/message-ratings.dto.js';
import { ChatFilesService } from '../services/chat-files.service.js';
import { PIN_LIMIT } from '../lib/chat-marks.js';
import { ChatsService } from '../services/chats.service.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

/** The response header that says whether older messages remain before a page (`true` or `false`). */
export const HAS_MORE_HEADER = 'X-Has-More';

const NOT_SHARED =
  "The chat isn't shared with the caller (a member of its workspace): `error.details` has `creator` (`{ userId, name }`), `askFrom` " +
  '(`creator`, or `admins` once the creator left), `canRequestAccess` and `request` (their open request, or null): POST ' +
  '/v1/chats/{chatId}/access-requests asks for access. Nothing else about the chat.';

@ApiTags('Chats')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class ChatsController {
  constructor(
    private readonly chats: ChatsService,
    private readonly chatFiles: ChatFilesService,
  ) {}

  @Get('workspaces/:id/chats')
  @ApiOperation({
    summary: "The caller's chats in a workspace, theirs and those shared with them",
    description:
      'The ones the caller pinned first, newest pin first, then the rest most recently active first. Their archived chats are left out; ' +
      '`archived=true` lists only those, most recently archived first (contracts/product-api.md, "Pin, archive and delete").',
  })
  @ApiOkResponse({ type: ChatDto, isArray: true })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListChatsQueryDto): Promise<ChatDto[]> {
    return this.chats.list(actor, id, {
      file: query.file ? { nodeId: query.file, path: query.path } : undefined,
      archived: query.archived === 'true',
    });
  }

  @Post('workspaces/:id/chats')
  @ApiOperation({ summary: 'Start a chat', description: 'With `focusId`, within a team the caller is in or a project they can open (400 otherwise).' })
  @ApiCreatedResponse({ type: ChatDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateChatDto): Promise<ChatDto> {
    return this.chats.create(actor, id, { title: body.title, focusId: body.focusId ?? null });
  }

  @Get('chats/:chatId')
  @ApiOperation({ summary: 'A chat the caller started, or one shared with them' })
  @ApiOkResponse({ type: ChatDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: NOT_SHARED })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<ChatDto> {
    return this.chats.get(actor, chatId);
  }

  @Patch('chats/:chatId')
  @ApiOperation({
    summary: 'Rename a chat, or set its focus',
    description:
      "Only the chat's creator can. `title: null` clears it (the UI shows \"New chat\"). `focusId` sets its focus, a team the caller is in or a project they can open (400 otherwise); " +
      "`focusId: null` clears it. The chat's runs from then on work from that folder, with its context. The chat keeps its place in the list.",
  })
  @ApiOkResponse({ type: ChatDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse, description: `A member it is shared with (only its creator renames it), or: ${NOT_SHARED}` })
  @ApiNotFoundResponse({ type: ErrorResponse })
  update(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Body() body: UpdateChatDto): Promise<ChatDto> {
    return this.chats.update(actor, chatId, { title: body.title, focusId: body.focusId });
  }

  @Delete('chats/:chatId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a chat for everyone',
    description:
      "Its creator, or an owner or admin of its workspace. A run at work in it is stopped first. The chat, its messages and its members " +
      'go from every route, list and search, and its runs answer 404; they keep counting in spend. It can\'t be undone ' +
      '(contracts/product-api.md, "Pin, archive and delete").',
  })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse, description: `A member it is shared with (only its creator, owners and admins delete it), or: ${NOT_SHARED}` })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such chat, or it was deleted.' })
  async remove(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<void> {
    await this.chats.delete(actor, chatId);
  }

  // --- the caller's own pin and archive (contracts/product-api.md, "Pin, archive and delete") ---

  @Put('chats/:chatId/pin')
  @ApiOperation({
    summary: 'Pin a chat to the top of your lists',
    description: `Yours only: others don't see it. Newest pin first; at most ${PIN_LIMIT} (409 past that). Pinning an archived chat brings it back.`,
  })
  @ApiOkResponse({ type: ChatDto })
  @ApiConflictResponse({ type: ErrorResponse, description: `You have ${PIN_LIMIT} chats pinned already: \`details.limit\`.` })
  @ApiForbiddenResponse({ type: ErrorResponse, description: NOT_SHARED })
  @ApiNotFoundResponse({ type: ErrorResponse })
  pin(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<ChatDto> {
    return this.chats.pin(actor, chatId);
  }

  @Delete('chats/:chatId/pin')
  @ApiOperation({ summary: 'Unpin a chat', description: 'It goes back among your other chats, by when it was last active.' })
  @ApiOkResponse({ type: ChatDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: NOT_SHARED })
  @ApiNotFoundResponse({ type: ErrorResponse })
  unpin(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<ChatDto> {
    return this.chats.unpin(actor, chatId);
  }

  @Put('chats/:chatId/archive')
  @ApiOperation({
    summary: 'Archive a chat out of your lists',
    description:
      "Yours only: its members still see it, search still finds it, and a run at work in it goes on. It unpins it. List your archived chats " +
      'with `archived=true`; a message you post in it brings it back.',
  })
  @ApiOkResponse({ type: ChatDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: NOT_SHARED })
  @ApiNotFoundResponse({ type: ErrorResponse })
  archive(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<ChatDto> {
    return this.chats.archive(actor, chatId);
  }

  @Delete('chats/:chatId/archive')
  @ApiOperation({ summary: 'Bring an archived chat back to your lists' })
  @ApiOkResponse({ type: ChatDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: NOT_SHARED })
  @ApiNotFoundResponse({ type: ErrorResponse })
  unarchive(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<ChatDto> {
    return this.chats.unarchive(actor, chatId);
  }

  @Get('chats/:chatId/messages')
  @ApiOperation({
    summary: "A page of a chat's messages, oldest first",
    description:
      'The newest `limit` messages (200 by default, at most 200), and with `before` (a message id) the ones before it. ' +
      `The \`${HAS_MORE_HEADER}\` header says whether older messages remain: page back with the id of the oldest message you have. ` +
      "In a shared chat, an agent's message whose run used a folder the caller can't open comes with `hidden: true` and `sources` instead of its " +
      "content, and an attachment in such a folder as `{ hidden: true, name }` (contracts/chat-sharing.md).",
  })
  @ApiResponse({
    status: 200,
    type: MessageDto,
    isArray: true,
    headers: { [HAS_MORE_HEADER]: { description: '`true` when older messages remain before this page, else `false`.', schema: { type: 'string', enum: ['true', 'false'] } } },
  })
  @ApiBadRequestResponse({ type: ErrorResponse, description: '`before` is not a message in this chat.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: NOT_SHARED })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async messages(
    @CurrentActor() actor: Actor,
    @Param('chatId') chatId: string,
    @Query() query: ListMessagesQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MessageDto[]> {
    const page = await this.chats.listMessages(actor, chatId, query);
    res.setHeader(HAS_MORE_HEADER, String(page.hasMore));
    return page.messages;
  }

  @Post('chats/:chatId/messages')
  @ApiOperation({
    summary: 'Add a message',
    description:
      "Saved as a `user` message from the caller: the chat's creator, or a member it is shared with to reply. When the message names an agent, " +
      "or the chat or workspace has one, it also starts a run that acts for the caller, and the message's `runId` names it; follow it with " +
      'GET /v1/runs/{runId}/events. A chat runs one agent run at a time (409 while one is going: send to it with POST /v1/runs/{runId}/messages). ' +
      'With `answer: false` it is for the people in the chat: nothing starts, and nothing is in its way. Each attachment, and what the message is about, must be ' +
      'something the caller can open.',
  })
  @ApiCreatedResponse({ type: MessageDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "An attachment, or a thing the message is about, that the caller can't open, or an agent that can't start." })
  @ApiForbiddenResponse({ type: ErrorResponse, description: `A member with view access, or: ${NOT_SHARED}` })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'An agent run is still going in this chat.' })
  post(
    @CurrentActor() actor: Actor,
    @Param('chatId') chatId: string,
    @Body() body: PostMessageDto,
  ): Promise<MessageDto> {
    return this.chats.postMessage(actor, chatId, body);
  }

  @Delete('chats/:chatId/messages/:messageId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Take back a message sent while an agent works',
    description:
      'Its sender only, while `delivery.state` is `queued`: the agent never gets it, and it leaves every list, history and search ' +
      '(contracts/agent-runs.md, "Messages while a run works"). 409 once the agent has it. Other messages can\'t be removed.',
  })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse, description: `Someone else's message, or: ${NOT_SHARED}` })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such message waiting in this chat.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The agent has it already.' })
  async removeQueued(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Param('messageId') messageId: string): Promise<void> {
    await this.chats.removeQueued(actor, chatId, messageId);
  }

  // --- the caller's own ratings (contracts/product-api.md, "Rating an answer") ---

  @Put('chats/:chatId/messages/:messageId/rating')
  @ApiOperation({
    summary: "Rate an agent's answer",
    description:
      "Good answer (`up`) or Bad answer (`down`), replacing the caller's rating before. Theirs only: nobody else sees it, and it comes back " +
      "as `myRating` on the message in GET /v1/chats/{chatId}/messages. Anyone who reads the chat may, view members too; an agent run can't. " +
      "Only an agent's answer the caller sees.",
  })
  @ApiOkResponse({ type: MessageRatingDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "`value` isn't `up` or `down`, or the message isn't an agent's." })
  @ApiForbiddenResponse({ type: ErrorResponse, description: `An agent run, an answer hidden from the caller, or: ${NOT_SHARED}` })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such chat, or no such message in it.' })
  rate(
    @CurrentActor() actor: Actor,
    @Param('chatId') chatId: string,
    @Param('messageId') messageId: string,
    @Body() body: RateMessageDto,
  ): Promise<MessageRatingDto> {
    return this.chats.rateMessage(actor, chatId, messageId, body.value);
  }

  @Delete('chats/:chatId/messages/:messageId/rating')
  @HttpCode(204)
  @ApiOperation({ summary: 'Take back your rating of an answer', description: 'None given: nothing changes.' })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ type: ErrorResponse, description: `An agent run, or: ${NOT_SHARED}` })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No such chat, or no such message in it.' })
  async unrate(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Param('messageId') messageId: string): Promise<void> {
    await this.chats.rateMessage(actor, chatId, messageId, null);
  }

  // --- sharing (contracts/chat-sharing.md) -------------------------------------------------------

  @Get('chats/:chatId/members')
  @ApiOperation({ summary: 'Who a chat is shared with', description: 'Anyone who reads the chat may ask.' })
  @ApiOkResponse({ type: ChatMembersDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: NOT_SHARED })
  @ApiNotFoundResponse({ type: ErrorResponse })
  members(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<ChatMembersDto> {
    return this.chats.listMembers(actor, chatId);
  }

  @Put('chats/:chatId/members')
  @ApiOperation({
    summary: 'Share a chat, or change who can reply',
    description:
      "Only the chat's creator can. Adds people to view or to reply, or changes their access; people not listed stay as they are. " +
      'Only members of the chat\'s workspace can be added (400 otherwise). Returns who the chat is shared with now.',
  })
  @ApiOkResponse({ type: ChatMembersDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Someone listed is not a member of the workspace, is listed twice, or is the creator.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: `A member it is shared with, or: ${NOT_SHARED}` })
  @ApiNotFoundResponse({ type: ErrorResponse })
  putMembers(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Body() body: PutChatMembersDto): Promise<ChatMembersDto> {
    return this.chats.putMembers(actor, chatId, body.people);
  }

  @Post('chats/:chatId/files-token')
  @HttpCode(200)
  @ApiOperation({
    summary: "A storage token for the chat's own files",
    description:
      "Pasted and dropped files live in the chat's private share root (contracts/product-api.md, \"Pasting and dropping files into a message\"). " +
      "Its creator and reply members can list, read and add (the first call makes the root); view members can list and read. Nobody else, " +
      'owners and admins included. 404 for a view member before the chat has files.',
  })
  @ApiOkResponse({ type: ChatFilesTokenDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "The chat isn't shared with the caller." })
  @ApiNotFoundResponse({ type: ErrorResponse })
  filesToken(@CurrentActor() actor: Actor, @Param('chatId') chatId: string): Promise<ChatFilesTokenDto> {
    return this.chatFiles.token(actor, chatId);
  }

  @Post('workspaces/:id/from-chats-token')
  @HttpCode(200)
  @ApiOperation({
    summary: 'From chats: the chats with files you read, and a read-only token for them',
    description:
      'The view inside My files of the files pasted and dropped into the chats the caller can read, one folder per chat ' +
      '(contracts/product-api.md, "From chats"), newest first, with a storage token that can list and read their roots (the 100 newest), never write.',
  })
  @ApiOkResponse({ type: FromChatsTokenDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  fromChatsToken(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<FromChatsTokenDto> {
    return this.chatFiles.fromChats(actor, id);
  }

  @Delete('chats/:chatId/members/:userId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Take someone off a chat, or leave it', description: "The chat's creator takes anyone off; a member can leave." })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ErrorResponse, description: "The chat's creator, who can't leave it." })
  @ApiForbiddenResponse({ type: ErrorResponse, description: `A member taking someone else off, or: ${NOT_SHARED}` })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async removeMember(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Param('userId') userId: string): Promise<void> {
    await this.chats.removeMember(actor, chatId, userId);
  }

  @Post('chats/:chatId/share-check')
  @AllowedWhileSuspended()
  @HttpCode(200)
  @ApiOperation({
    summary: 'What sharing would hide from each person',
    description:
      "Only the chat's creator can ask. For each person, the folders the chat used that they can't open, with how many of its attachments, " +
      "steps and agents' messages used each. An empty `hidden`: they will see everything. Advice only: hiding happens whenever someone reads.",
  })
  @ApiOkResponse({ type: ShareCheckResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Someone listed is not a member of the workspace.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: `A member it is shared with, or: ${NOT_SHARED}` })
  @ApiNotFoundResponse({ type: ErrorResponse })
  shareCheck(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Body() body: ShareCheckDto): Promise<ShareCheckResultDto> {
    return this.chats.shareCheck(actor, chatId, body.userIds);
  }
}
