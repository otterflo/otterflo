import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';
import { FilesHomeDto, FilesHomeVisitDto } from '../dto/files-home.dto.js';
import { FilesHomeService } from '../services/files-home.service.js';

@ApiTags('Files')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/files-home')
export class FilesHomeController {
  constructor(private readonly home: FilesHomeService) {}

  @Get()
  @ApiOperation({
    summary: 'Files Home: Jump back in and Since you were here',
    description:
      'The files you most likely want next, each with its reason, and what changed since your last visit (change events, the runs they name, ' +
      'and comments), in the folders you can open now.',
  })
  @ApiOkResponse({ type: FilesHomeDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<FilesHomeDto> {
    return this.home.home(actor, id);
  }

  @Post('seen')
  @HttpCode(200)
  // It changes no files, so it answers while the workspace is suspended.
  @AllowedWhileSuspended()
  @ApiOperation({
    summary: 'Say you saw Files Home',
    description: 'Extends your visit, or starts a new one when you last saw Home 30 minutes ago or more. "Since you were here" starts where your previous visit ended.',
  })
  @ApiOkResponse({ type: FilesHomeVisitDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  seen(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<FilesHomeVisitDto> {
    return this.home.seen(actor, id);
  }
}
