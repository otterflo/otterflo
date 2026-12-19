import { Body, Controller, Delete, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { SetOnDto } from '../dto/lookups.dto.js';
import type { TeamLookupDto, TeamRowDto, TeamTargetClearedDto } from '../dto/lookups.dto.js';
import { LookupsService } from '../services/lookups.service.js';

/** A team folder's lookups (contracts/lookups.md, "REST for the Lookups pages"): owners and admins. */
@ApiTags('Lookups')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/teams/:teamId/lookups')
export class TeamLookupsController {
  constructor(private readonly lookups: LookupsService) {}

  @Put('categories/:category')
  @ApiOperation({ summary: 'Turn a category on or off for a team folder' })
  setCategory(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('teamId') teamId: string, @Param('category') category: string, @Body() body: SetOnDto): Promise<TeamRowDto> {
    return this.lookups.setTeamCategory(actor, id, teamId, category, body.on);
  }

  @Put(':lookup')
  @ApiOperation({ summary: 'Turn one lookup on or off for a team folder' })
  setLookup(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('teamId') teamId: string, @Param('lookup') lookup: string, @Body() body: SetOnDto): Promise<TeamLookupDto> {
    return this.lookups.setTeamLookup(actor, id, teamId, lookup, body.on);
  }

  @Delete(':target')
  @ApiOperation({ summary: "Put a team folder's switch back to the default: all, category:<id> or lookup:<id>" })
  clear(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('teamId') teamId: string, @Param('target') target: string): Promise<TeamTargetClearedDto> {
    return this.lookups.clearTeamTarget(actor, id, teamId, target);
  }
}
