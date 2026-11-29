import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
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
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { invalid } from '../../common/lib/errors.js';
import {
  DecideInstructionsRequestDto,
  InstructionLayerDto,
  InstructionLayersDto,
  InstructionsRequestDto,
  InstructionVersionDto,
  InstructionVersionsQueryDto,
  PutInstructionsDto,
  RestoreInstructionsDto,
  SuggestedInstructionsDto,
  SuggestInstructionsDto,
} from '../dto/instructions.dto.js';
import { type InstructionScope, isScope } from '../lib/instruction-rules.js';
import { InstructionRequestsService } from '../services/instruction-requests.service.js';
import { InstructionsService } from '../services/instructions.service.js';

const scopeOf = (value: string): InstructionScope => {
  if (!isScope(value)) throw invalid('The scope is workspace or personal.');
  return value;
};

/**
 * Agent instructions (contracts/agents-anywhere.md, "Instructions"): the workspace's
 * "Instructions for every agent" and each person's own, with their versions, for Settings ›
 * Agents; and owners' and admins' answers to agents' requests to change the workspace's or a
 * team's. A team's instructions are its folder's AGENTS.md, changed in Files.
 */
@ApiTags('Instructions')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/instructions')
export class InstructionsController {
  constructor(
    private readonly instructions: InstructionsService,
    private readonly requests: InstructionRequestsService,
  ) {}

  @Get()
  @ApiOperation({ summary: "The workspace's instructions and the caller's own" })
  @ApiOkResponse({ type: InstructionLayersDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<InstructionLayersDto> {
    return this.instructions.get(actor, id) as Promise<InstructionLayersDto>;
  }

  @Put(':scope')
  @ApiParam({ name: 'scope', enum: ['workspace', 'personal'] })
  @ApiOperation({
    summary: 'Change a layer',
    description: "`workspace`: owners and admins, at most 8,000 characters. `personal`: each person's own, at most 4,000. Signed in. A new version, unless the text is the same.",
  })
  @ApiOkResponse({ type: InstructionLayerDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Over the limit, or `team` (its file is changed in Files).' })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A stale `baseVersion`; `details.version` is the version now.' })
  put(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('scope') scope: string, @Body() body: PutInstructionsDto): Promise<InstructionLayerDto> {
    return this.instructions.put(actor, id, scopeOf(scope), body) as Promise<InstructionLayerDto>;
  }

  @Get(':scope/versions')
  @ApiParam({ name: 'scope', enum: ['workspace', 'personal'] })
  @ApiOperation({ summary: "A layer's versions, newest first", description: 'Any member for the workspace\'s; each person their own.' })
  @ApiOkResponse({ type: InstructionVersionDto, isArray: true })
  @ApiBadRequestResponse({ type: ErrorResponse })
  versions(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('scope') scope: string, @Query() query: InstructionVersionsQueryDto): Promise<InstructionVersionDto[]> {
    return this.instructions.listVersions(actor, id, scopeOf(scope), query.limit);
  }

  @Post(':scope/restore')
  @HttpCode(200)
  @ApiParam({ name: 'scope', enum: ['workspace', 'personal'] })
  @ApiOperation({ summary: 'Restore a version', description: 'As for changing the layer: the old text comes back as a new version.' })
  @ApiOkResponse({ type: InstructionLayerDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  restore(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('scope') scope: string, @Body() body: RestoreInstructionsDto): Promise<InstructionLayerDto> {
    return this.instructions.restore(actor, id, scopeOf(scope), body.version) as Promise<InstructionLayerDto>;
  }

  @Post('requests')
  @ApiOperation({
    summary: 'Suggest a change',
    description:
      "A member, to the workspace's instructions; anyone, to the instructions of a team they are on (its folder's AGENTS.md). Signed in. " +
      "It waits for the workspace's owners and admins in their Inbox, as an agent's request does, and the outcome comes back to the caller's. " +
      "Owners and admins change the workspace's instructions themselves (`400`).",
  })
  @ApiCreatedResponse({ type: SuggestedInstructionsDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'No reason, over the limit, nothing changed, or an owner or admin suggesting to the workspace.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'A stale `baseVersion`; `details.version` is the version now.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'A team the caller isn\'t on.' })
  suggest(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: SuggestInstructionsDto): Promise<SuggestedInstructionsDto> {
    return this.requests.suggest(actor, id, body);
  }

  @Get('requests/:requestId')
  @ApiOperation({ summary: 'A request to change instructions', description: 'Owners and admins, and its asker.' })
  @ApiOkResponse({ type: InstructionsRequestDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  request(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('requestId') requestId: string): Promise<InstructionsRequestDto> {
    return this.requests.view(actor, id, requestId);
  }

  @Post('requests/:requestId/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: "Approve an agent's change",
    description:
      "Owners and admins, signed in; the first answer counts. The change applies to the layer as it is now, as the person who asked: `409` once answered or expired, " +
      'or "The instructions changed since this was asked." when a patch no longer matches.',
  })
  @ApiOkResponse({ type: InstructionsRequestDto })
  @ApiConflictResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  approve(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('requestId') requestId: string, @Body() body: DecideInstructionsRequestDto): Promise<InstructionsRequestDto> {
    return this.requests.approve(actor, id, requestId, body.message);
  }

  @Post('requests/:requestId/deny')
  @HttpCode(200)
  @ApiOperation({ summary: "Deny an agent's change", description: 'Owners and admins, signed in; the first answer counts. `409` once answered or expired.' })
  @ApiOkResponse({ type: InstructionsRequestDto })
  @ApiConflictResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  deny(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('requestId') requestId: string, @Body() body: DecideInstructionsRequestDto): Promise<InstructionsRequestDto> {
    return this.requests.deny(actor, id, requestId, body.message);
  }
}
