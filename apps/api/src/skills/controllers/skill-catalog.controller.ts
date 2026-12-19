import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { AddCatalogSkillDto, SkillCatalogDto } from '../dto/skill-catalog.dto.js';
import { SkillDto } from '../dto/skills.dto.js';
import { SkillCatalogService } from '../services/skill-catalog.service.js';

/**
 * Verified skills (contracts/skills-catalog.md): the list Otterflo writes and checks, and adding one
 * to the workspace. Registered before SkillsController, so `catalog` is never read as a skill's id.
 */
@ApiTags('Skills')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/skills/catalog')
export class SkillCatalogController {
  constructor(private readonly catalog: SkillCatalogService) {}

  @Get()
  @ApiOperation({ summary: 'The verified skills: written and checked by Otterflo, with the copy of each you can open' })
  @ApiOkResponse({ type: SkillCatalogDto })
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<SkillCatalogDto> {
    return this.catalog.list(actor, id);
  }

  @Post(':catalogId/add')
  @HttpCode(201)
  @ApiOperation({ summary: 'Add a verified skill: a copy in the workspace (or a team folder, a project, your Private), Verified until edited' })
  @ApiCreatedResponse({ type: SkillDto })
  add(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('catalogId') catalogId: string, @Body() body: AddCatalogSkillDto): Promise<SkillDto> {
    return this.catalog.add(actor, id, catalogId, body);
  }
}
