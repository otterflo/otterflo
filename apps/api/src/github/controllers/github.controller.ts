import { Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { GithubRepositoryDto, GithubStatusDto, InstallLinkDto } from '../dto/github.dto.js';
import { GithubInstallationsService } from '../services/github-installations.service.js';
import { RepoMountsService } from '../services/repo-mounts.service.js';

/** A workspace's link to GitHub (contracts/github.md, "Install"). */
@ApiTags('GitHub')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/plugins/github')
export class GithubController {
  constructor(
    private readonly installations: GithubInstallationsService,
    private readonly mounts: RepoMountsService,
  ) {}

  @Get()
  @ApiOperation({ summary: "The workspace's GitHub link", description: 'Whether GitHub is set up on this server, by which provider, and the installation.' })
  @ApiOkResponse({ type: GithubStatusDto })
  status(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<GithubStatusDto> {
    return this.installations.status(actor, id);
  }

  @Post('install')
  @HttpCode(200)
  @ApiOperation({ summary: 'The install link', description: "Owners and admins. GitHub's page for installing the App, with a signed state for 10 minutes." })
  @ApiOkResponse({ type: InstallLinkDto })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The workspace is connected already.' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: "GitHub isn't set up on this server." })
  install(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<InstallLinkDto> {
    return this.installations.installLink(actor, id);
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Disconnect GitHub',
    description:
      'Owners and admins. Forgets the installation; GitHub keeps the App installed until someone uninstalls it there. Its repos stay in Files, disconnected, unless `repos=remove` unmounts them first.',
  })
  @ApiQuery({ name: 'repos', required: false, enum: ['keep', 'remove'], description: '`remove`: unmounts every repo first, as `DELETE /v1/plugins/repos/{mountId}` does. `keep` by default.' })
  @ApiNoContentResponse()
  async remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('repos') repos?: string): Promise<void> {
    // The repos first: when one fails, GitHub is still connected and it can be tried again.
    if (repos === 'remove') await this.mounts.removeAll(actor, id);
    await this.installations.remove(actor, id);
  }

  @Get('repositories')
  @ApiOperation({ summary: 'Repos the App can see', description: 'Owners and admins, for mounting: up to 1,000, by name.' })
  @ApiQuery({ name: 'q', required: false })
  @ApiOkResponse({ type: GithubRepositoryDto, isArray: true })
  repositories(@CurrentActor() actor: Actor, @Param('id') id: string, @Query('q') q?: string): Promise<GithubRepositoryDto[]> {
    return this.installations.repositories(actor, id, typeof q === 'string' ? q : undefined);
  }
}
