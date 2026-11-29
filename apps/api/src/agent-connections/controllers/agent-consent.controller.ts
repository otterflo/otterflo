import { Body, Controller, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import { ApiBadRequestResponse, ApiCookieAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ConsentInfoDto, PrepareConsentDto, PreparedConsentDto } from '../dto/agent-connections.dto.js';
import { AgentConnectionsService } from '../services/agent-connections.service.js';

/** The consent page's own routes (`<WEB_URL>/authorize`, contracts/agents-anywhere.md, "The consent page"). */
@ApiTags('Connected agents')
@ApiCookieAuth()
@Controller('v1/agent-connections/consent')
export class AgentConsentController {
  constructor(private readonly connections: AgentConnectionsService) {}

  @Get()
  @ApiOperation({
    summary: 'What the consent page shows',
    description: 'From Better Auth’s signed query: the agent, where it comes from, the workspace (or the person’s, to pick one), and the device.',
  })
  @ApiQuery({ name: 'oauthQuery', description: 'The signed query the page was opened with.' })
  @ApiOkResponse({ type: ConsentInfoDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "\"This sign-in link isn't valid. Start again from your agent.\"" })
  @ApiForbiddenResponse({ type: ErrorResponse, description: "\"You're not in this workspace.\", or a client the app made for someone else." })
  info(@CurrentActor() actor: Actor, @Query('oauthQuery') oauthQuery?: string): Promise<ConsentInfoDto> {
    return this.connections.consentInfo(actor, oauthQuery);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Prepare the connection this consent is for',
    description:
      'Makes or reuses the connection for the caller, the client and the workspace, for 10 minutes. ' +
      'Then the page calls POST /api/auth/oauth2/continue `{ postLogin: true, oauth_query }` and POST /api/auth/oauth2/consent `{ accept: true, oauth_query }`.',
  })
  @ApiOkResponse({ type: PreparedConsentDto })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  prepare(@CurrentActor() actor: Actor, @Req() req: Request, @Body() body: PrepareConsentDto): Promise<PreparedConsentDto> {
    return this.connections.prepareConsent(req, actor, body);
  }
}
