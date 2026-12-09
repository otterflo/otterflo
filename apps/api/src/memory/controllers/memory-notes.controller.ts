import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { MemoryNotesQueryDto, TaskMemoryNotesQueryDto } from '../dto/memory.dto.js';
import type { MemoryNoteView } from '../lib/memory-views.js';
import { MemoryService } from '../services/memory.service.js';

/**
 * The memory lines in a chat's timeline and a task's activity (contracts/memory.md, "The chat
 * line"): "Remembered for Fernway: … · Undo". Each reader sees only the notes they may: personal
 * ones their person alone, shared ones who can open the file.
 */
@ApiTags('Memory')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class MemoryNotesController {
  constructor(private readonly memory: MemoryService) {}

  @Get('chats/:chatId/memory-notes')
  @ApiOperation({ summary: "A chat's memory lines", description: 'For its readers, oldest first; `since` for the ones after a moment.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  chat(@CurrentActor() actor: Actor, @Param('chatId') chatId: string, @Query() query: MemoryNotesQueryDto): Promise<MemoryNoteView[]> {
    return this.memory.chatNotes(actor, chatId, query.since);
  }

  @Get('tasks/:taskId/memory-notes')
  @ApiOperation({ summary: "A task's memory lines", description: 'For who can see the task, oldest first. `workspaceId` as the task routes take it.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  task(@CurrentActor() actor: Actor, @Param('taskId') taskId: string, @Query() query: TaskMemoryNotesQueryDto): Promise<MemoryNoteView[]> {
    return this.memory.taskNotes(actor, taskId, query.workspaceId, query.since);
  }
}
