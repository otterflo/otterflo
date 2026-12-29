import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';
import { FilesHomeDto, FilesHomeVisitDto } from '../dto/files-home.dto.js';
import { HOME_INCLUDES, parseInclude } from '../lib/home-include.js';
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
  @ApiQuery({
    name: 'include',
    required: false,
    type: String,
    example: HOME_INCLUDES.join(','),
    description:
      'More in the answer, as names with commas between them. `own`: your own direct changes are in `changes` too. `repos`: `repoChanges`, the repos with new work. ' +
      '`lines`: `runs[].lines`, what each run added and removed in each file. `routines`: `runs[].routine`, the routine that started it.',
  })
  @ApiOkResponse({ type: FilesHomeDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'A name `include` does not take.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('include') include?: string): Promise<FilesHomeDto> {
    return this.home.home(actor, id, parseInclude(include));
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
