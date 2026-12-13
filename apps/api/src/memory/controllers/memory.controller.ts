import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { notFound } from '../../common/lib/errors.js';
import {
  AddMemoryDto,
  AddSuggestionDto,
  ForgetAllDto,
  MemoryDto,
  MemoryListQueryDto,
  MemoryRecentQueryDto,
  MemoryScopeQueryDto,
  PatchMemoryDto,
  PatchMemorySettingsDto,
  PutWorkspaceMemoryDto,
  RestoreWorkspaceMemoryDto,
  ShareMemoryDto,
  SuggestionsQueryDto,
  SuggestMemoryDto,
  WorkspaceMemoryVersionsQueryDto,
} from '../dto/memory.dto.js';
import type { MemoryView, PartView, SuggestionView } from '../lib/memory-views.js';
import type { WorkspaceMemoryVersion } from '../services/memory-files.service.js';
import type { MemorySettingsView } from '../services/memory-settings.service.js';
import { type ForgottenItem, MemoryService, type RecentItem } from '../services/memory.service.js';

/** A memory id from a path: `m_` or `h_` and 10 characters; anything else is no memory. */
const memoryIdOf = (value: string): string => {
  if (!/^[mh]_[0-9a-z]{10}$/.test(value)) throw notFound('That memory was not found.');
  return value;
};

/**
 * What Otterflo remembers (contracts/memory.md, "REST"): the memory files a person can open, their
 * own adds, edits, Forget with Undo and Restore, Keep, Share, Forget everything, Ask first's
 * suggestions, the workspace's own file, and Settings › Memory. Reads for members and their API
 * keys; every change signed in.
 */
@ApiTags('Memory')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id')
export class MemoryController {
  constructor(private readonly memory: MemoryService) {}

  @Get('memory')
  @ApiOperation({
    summary: 'The memory files the caller can open',
    description: "The workspace's first, then team folders (General first, then by name) each followed by its projects, then the caller's own. `q` narrows facts; `past` fills `past`.",
  })
  @ApiOkResponse({ schema: { type: 'object', properties: { parts: { type: 'array', items: { type: 'object' } } } } })
  @ApiNotFoundResponse({ type: ErrorResponse })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: MemoryListQueryDto): Promise<{ parts: PartView[] }> {
    return this.memory.list(actor, id, query);
  }

  @Get('memory/recent')
  @ApiOperation({ summary: 'Recently remembered', description: "Otterflo's saves (and, under Ask first, its suggestions) in files the caller can open, newest first, at most 100." })
  @ApiOkResponse({ schema: { type: 'object', properties: { items: { type: 'array', items: { type: 'object' } } } } })
  recent(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: MemoryRecentQueryDto): Promise<{ items: RecentItem[] }> {
    return this.memory.recent(actor, id, query.days ?? 7);
  }

  @Get('memory/forgotten')
  @ApiOperation({ summary: 'Forgotten in the last 30 days', description: 'In files the caller can edit; the words read from the file before the forget.' })
  @ApiOkResponse({ schema: { type: 'object', properties: { items: { type: 'array', items: { type: 'object' } } } } })
  forgotten(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: MemoryScopeQueryDto): Promise<{ items: ForgottenItem[] }> {
    return this.memory.forgotten(actor, id, query);
  }

  @Post('memory/forget-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Forget everything', description: 'Owners and admins for the workspace, a team folder or a project; each person their own. `count` must match.' })
  @ApiOkResponse({ schema: { type: 'object', properties: { forgotten: { type: 'number' } } } })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Something changed since the confirmation.' })
  forgetAll(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: ForgetAllDto): Promise<{ forgotten: number }> {
    return this.memory.forgetAll(actor, id, body);
  }

  @Get('memory/suggestions')
  @ApiOperation({ summary: 'Suggestions (Ask first)', description: 'Those the caller may answer, and those they asked.' })
  suggestions(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: SuggestionsQueryDto): Promise<SuggestionView[]> {
    return this.memory.suggestions(actor, id, query.status ?? null);
  }

  @Post('memory/suggestions')
  @ApiOperation({ summary: 'Suggest a memory', description: "For a person who can't add it themselves: a member and the workspace's file." })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  @ApiBadRequestResponse({ type: ErrorResponse })
  suggest(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: SuggestMemoryDto): Promise<SuggestionView> {
    return this.memory.suggest(actor, id, body);
  }

  @Post('memory/suggestions/:suggestionId/add')
  @HttpCode(200)
  @ApiOperation({ summary: 'Add a suggestion', description: '`text` edits it first. 409 once answered or expired, or when the fact it replaces changed since.' })
  @ApiOkResponse({ type: MemoryDto })
  @ApiConflictResponse({ type: ErrorResponse })
  addSuggestion(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('suggestionId') suggestionId: string, @Body() body: AddSuggestionDto): Promise<MemoryView> {
    return this.memory.addSuggestion(actor, id, suggestionId, body);
  }

  @Post('memory/suggestions/:suggestionId/dismiss')
  @HttpCode(200)
  @ApiOperation({ summary: 'Not now' })
  dismissSuggestion(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('suggestionId') suggestionId: string): Promise<{ id: string; status: 'dismissed' }> {
    return this.memory.dismissSuggestion(actor, id, suggestionId);
  }

  @Get('inbox/memory')
  @ApiTags('Inbox')
  @ApiOperation({ summary: 'Memory suggestions waiting for the caller, for the Inbox' })
  inbox(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<SuggestionView[]> {
    return this.memory.inbox(actor, id);
  }

  @Get('memory/settings')
  @ApiOperation({ summary: 'Settings › Memory' })
  settings(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<MemorySettingsView> {
    return this.memory.getSettings(actor, id);
  }

  @Patch('memory/settings')
  @ApiOperation({ summary: 'Change memory settings', description: "Owners and admins change the workspace's and team folders'; each person their own Learn about me." })
  @ApiForbiddenResponse({ type: ErrorResponse })
  patchSettings(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PatchMemorySettingsDto): Promise<MemorySettingsView> {
    return this.memory.patchSettings(actor, id, body);
  }

  @Get('memory/workspace/file')
  @ApiOperation({ summary: "The workspace's own memory file, /MEMORY.md" })
  workspaceFile(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.memory.workspaceFile(actor, id);
  }

  @Put('memory/workspace/file')
  @ApiOperation({ summary: "Change the workspace's memory file", description: 'Owners and admins, with the version it is based on.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A stale `baseVersion`.' })
  putWorkspaceFile(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PutWorkspaceMemoryDto) {
    return this.memory.putWorkspaceFile(actor, id, body);
  }

  @Get('memory/workspace/versions')
  @ApiOperation({ summary: "The workspace's memory file's versions, newest first" })
  workspaceVersions(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: WorkspaceMemoryVersionsQueryDto): Promise<WorkspaceMemoryVersion[]> {
    return this.memory.workspaceVersions(actor, id, query.limit ?? 20);
  }

  @Post('memory/workspace/restore')
  @HttpCode(200)
  @ApiOperation({ summary: "Restore a version of the workspace's memory file", description: 'Owners and admins: a new version with its text.' })
  restoreWorkspace(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: RestoreWorkspaceMemoryDto) {
    return this.memory.restoreWorkspaceVersion(actor, id, body.version);
  }

  @Post('memory/reindex')
  @HttpCode(202)
  @ApiOperation({ summary: 'Read every memory file again', description: 'Owners and admins; in the background.' })
  reindex(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<{ status: 'started' }> {
    return this.memory.reindex(actor, id);
  }

  @Post('memory')
  @ApiOperation({ summary: 'Add a memory', description: "Who can edit the target file; `confirmedBy` is the caller. A member adding to the workspace's gets 403: suggest it instead." })
  @ApiCreatedResponse({ type: MemoryDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: '`memory_refused`: a password or key, or over 280 characters.' })
  @ApiConflictResponse({ type: ErrorResponse, description: '`memory_full`.' })
  add(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: AddMemoryDto): Promise<MemoryView> {
    return this.memory.add(actor, id, body);
  }

  @Get('memory/:memoryId')
  @ApiOperation({ summary: 'One memory', description: 'Who can open its file; 404 otherwise.' })
  @ApiOkResponse({ type: MemoryDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('memoryId') memoryId: string): Promise<MemoryView> {
    return this.memory.get(actor, id, memoryIdOf(memoryId));
  }

  @Patch('memory/:memoryId')
  @ApiOperation({ summary: 'Edit a memory', description: 'Without `changed`, the words corrected in place; with `changed: true`, the old fact moves to Past and a new one takes its place.' })
  @ApiOkResponse({ type: MemoryDto })
  patch(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('memoryId') memoryId: string, @Body() body: PatchMemoryDto): Promise<MemoryView> {
    return this.memory.patch(actor, id, memoryIdOf(memoryId), body);
  }

  @Post('memory/:memoryId/forget')
  @HttpCode(200)
  @ApiOperation({ summary: 'Forget a memory (and Undo)', description: "Who can edit its file; for one of Otterflo's saves of the last 7 days, also the person whose work it came from." })
  forget(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('memoryId') memoryId: string): Promise<{ id: string; forgottenAt: string; restoreUntil: string }> {
    return this.memory.forget(actor, id, memoryIdOf(memoryId));
  }

  @Post('memory/:memoryId/keep')
  @HttpCode(200)
  @ApiOperation({ summary: 'Keep a memory', description: 'The caller joins `confirmedBy`.' })
  @ApiOkResponse({ type: MemoryDto })
  keep(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('memoryId') memoryId: string): Promise<MemoryView> {
    return this.memory.keep(actor, id, memoryIdOf(memoryId));
  }

  @Post('memory/:memoryId/restore')
  @HttpCode(200)
  @ApiOperation({ summary: 'Restore a memory', description: 'A forgotten fact (30 days) comes back where it was; a Past fact becomes current again.' })
  @ApiOkResponse({ type: MemoryDto })
  restore(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('memoryId') memoryId: string): Promise<MemoryView> {
    return this.memory.restore(actor, id, memoryIdOf(memoryId));
  }

  @Post('memory/:memoryId/share')
  @ApiOperation({ summary: 'Share a personal memory', description: "Added at once where the caller can edit the target; a suggestion otherwise. 400 for one learned from something only they can see." })
  @ApiCreatedResponse({ schema: { type: 'object' } })
  share(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('memoryId') memoryId: string, @Body() body: ShareMemoryDto) {
    return this.memory.share(actor, id, memoryIdOf(memoryId), body);
  }
}
