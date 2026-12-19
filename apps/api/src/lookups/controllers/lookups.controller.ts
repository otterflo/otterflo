import { Body, Controller, Get, Param, Patch, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { PatchLookupSettingsDto, SetLookupDto, SetOnDto } from '../dto/lookups.dto.js';
import type { AnswerersDto, LookupCategoryPageDto, LookupRowDto, LookupSettingsDto, LookupsPageDto } from '../dto/lookups.dto.js';
import { LookupsService } from '../services/lookups.service.js';

/**
 * The Lookups pages (contracts/lookups.md, "REST for the Lookups pages"): the categories, a
 * category's lookups and team folders, what answers a lookup instead, and the settings. Members
 * read; owners and admins change.
 */
@ApiTags('Lookups')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/lookups')
export class LookupsController {
  constructor(private readonly lookups: LookupsService) {}

  @Get()
  @ApiOperation({ summary: 'The Lookups page: the categories, the cap and every lookup' })
  page(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<LookupsPageDto> {
    return this.lookups.page(actor, id);
  }

  @Patch('settings')
  @ApiOperation({ summary: "Change the lookups' monthly cap (owners) or whether new team folders start on (owners and admins)" })
  settings(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PatchLookupSettingsDto): Promise<LookupSettingsDto> {
    return this.lookups.patchSettings(actor, id, body);
  }

  @Get('categories/:category')
  @ApiOperation({ summary: "A category's page: its lookups and team folders" })
  category(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('category') category: string): Promise<LookupCategoryPageDto> {
    return this.lookups.categoryPage(actor, id, category);
  }

  @Put('categories/:category')
  @ApiOperation({ summary: 'Turn a category on or off for the workspace (owners and admins)' })
  setCategory(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('category') category: string, @Body() body: SetOnDto): Promise<LookupCategoryPageDto> {
    return this.lookups.setCategory(actor, id, category, body.on);
  }

  @Get(':lookup/answerers')
  @ApiOperation({ summary: "The workspace's plugin accounts that can answer a lookup instead" })
  answerers(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('lookup') lookup: string): Promise<AnswerersDto> {
    return this.lookups.answerers(actor, id, lookup);
  }

  @Put(':lookup')
  @ApiOperation({ summary: 'Turn a lookup on or off, or say which plugin answers it instead (owners and admins)' })
  setLookup(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('lookup') lookup: string, @Body() body: SetLookupDto): Promise<LookupRowDto> {
    return this.lookups.setLookup(actor, id, lookup, body);
  }
}
