import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { CreatedRunnerDto, CreateRunnerDto, RenameRunnerDto, RunnerDto } from '../dto/runners.dto.js';
import { RunnersService } from '../services/runners.service.js';

/** Remote runners, for owners and admins (contracts/remote-runners.md, "Managing runners"). */
@ApiTags('Runners')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller()
export class RunnersController {
  constructor(private readonly runners: RunnersService) {}

  @Get('v1/workspaces/:id/runners')
  @ApiOperation({ summary: "The workspace's remote runners", description: 'Owners and admins. Revoked runners are left out.' })
  @ApiOkResponse({ type: RunnerDto, isArray: true })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'A member.' })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<RunnerDto[]> {
    return this.runners.list(actor, id);
  }

  @Post('v1/workspaces/:id/runners')
  @ApiOperation({
    summary: 'Add a remote runner',
    description: 'Its token is shown this once: the runner on your own machine sends it to dial out (`otterflo-runner remote`).',
  })
  @ApiCreatedResponse({ type: CreatedRunnerDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'A member.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A runner with that name is in the workspace.' })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateRunnerDto): Promise<CreatedRunnerDto> {
    return this.runners.create(actor, id, body.name);
  }

  @Patch('v1/runners/:runnerId')
  @ApiOperation({ summary: 'Rename a remote runner' })
  @ApiOkResponse({ type: RunnerDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse })
  rename(@CurrentActor() actor: Actor, @Param('runnerId') runnerId: string, @Body() body: RenameRunnerDto): Promise<RunnerDto> {
    return this.runners.rename(actor, runnerId, body.name);
  }

  @Delete('v1/runners/:runnerId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Revoke a remote runner',
    description: 'Its token stops working at once, its open runs end, and the sources it served wait for another runner or a connection.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  async revoke(@CurrentActor() actor: Actor, @Param('runnerId') runnerId: string): Promise<void> {
    await this.runners.revoke(actor, runnerId);
  }
}
