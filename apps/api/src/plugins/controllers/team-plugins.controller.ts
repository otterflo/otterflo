import { Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { SetTeamPluginDto } from '../dto/plugins.dto.js';
import { TeamPluginsService } from '../services/team-plugins.service.js';

const OBJECT = { schema: { type: 'object' } } as const;

/** Teamspace plugins (contracts/plugins.md, "Teamspace plugins"). */
@ApiTags('Plugins')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id')
export class TeamPluginsController {
  constructor(private readonly teams: TeamPluginsService) {}

  @Get('teams/:teamId/plugins')
  @ApiOperation({
    summary: "A team's plugins",
    description:
      'How the team uses each provider: `shared` (workspace accounts it uses) or `each_person` (every member connects their own), with your own account, ' +
      'how many members connected theirs, the rules, and your nudges. Members of the team, owners and admins.',
  })
  @ApiOkResponse(OBJECT)
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('teamId') teamId: string) {
    return this.teams.get(actor, id, teamId);
  }

  @Put('teams/:teamId/plugins/:provider')
  @HttpCode(200)
  @ApiOperation({ summary: 'Set how a team uses a provider', description: 'Owners and admins, signed in.' })
  @ApiOkResponse(OBJECT)
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiForbiddenResponse({ type: ErrorResponse })
  set(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('teamId') teamId: string, @Param('provider') provider: string, @Body() body: SetTeamPluginDto) {
    return this.teams.set(actor, id, teamId, provider, body.mode);
  }

  @Delete('teams/:teamId/plugins/:provider')
  @ApiOperation({ summary: 'Turn a provider off for a team', description: "Its setting goes, and so do the team's entries on workspace accounts of it. Owners and admins, signed in." })
  @ApiOkResponse(OBJECT)
  @ApiForbiddenResponse({ type: ErrorResponse })
  remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('teamId') teamId: string, @Param('provider') provider: string) {
    return this.teams.remove(actor, id, teamId, provider);
  }

  @Get('plugins/nudges')
  @ApiOperation({ summary: "Your teams' each-person plugins you haven't connected", description: 'For the Plugins home: connect your own account of each.' })
  @ApiOkResponse(OBJECT)
  nudges(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.teams.nudges(actor, id);
  }
}
