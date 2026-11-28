import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { RepoBranchDto, RepoFileDto, RepoFileQueryDto, RepoPullDto, RepoPullsQueryDto, RepoTreeDto, RepoTreeQueryDto } from '../dto/repo-reads.dto.js';
import { RepoReadsService } from '../services/repo-reads.service.js';

/** The reads of a mounted repo (contracts/github.md, "Reads"): who can read its folder. */
@ApiTags('GitHub')
@ApiCookieAuth()
@ApiBearerAuth()
@ApiNotFoundResponse({ type: ErrorResponse })
@ApiServiceUnavailableResponse({ type: ErrorResponse, description: "GitHub is off, the link is gone or suspended, or GitHub can't be read now." })
@Controller('v1/plugins/repos/:mountId')
export class RepoReadsController {
  constructor(private readonly reads: RepoReadsService) {}

  @Get('branches')
  @ApiOperation({ summary: "A repo's branches", description: 'The default branch, then the branches tasks made, then the others, up to 100.' })
  @ApiOkResponse({ type: RepoBranchDto, isArray: true })
  branches(@CurrentActor() actor: Actor, @Param('mountId') mountId: string): Promise<RepoBranchDto[]> {
    return this.reads.branches(actor, mountId);
  }

  @Get('pull-requests')
  @ApiOperation({ summary: "A repo's pull requests", description: 'Open ones by default, newest first, up to 50, with their checks.' })
  @ApiOkResponse({ type: RepoPullDto, isArray: true })
  pulls(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Query() query: RepoPullsQueryDto): Promise<RepoPullDto[]> {
    return this.reads.pulls(actor, mountId, query.state ?? 'open');
  }

  @Get('tree')
  @ApiOperation({ summary: 'One folder of a repo at a branch', description: 'Folders first, a page at a time, with sizes, last commits and changes against the default branch.' })
  @ApiOkResponse({ type: RepoTreeDto })
  tree(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Query() query: RepoTreeQueryDto): Promise<RepoTreeDto> {
    return this.reads.tree(actor, mountId, query);
  }

  @Get('file')
  @ApiOperation({ summary: 'One file of a repo at a branch', description: 'Its first 1 MiB as text (null when binary), and the lines the branch added.' })
  @ApiOkResponse({ type: RepoFileDto })
  file(@CurrentActor() actor: Actor, @Param('mountId') mountId: string, @Query() query: RepoFileQueryDto): Promise<RepoFileDto> {
    return this.reads.file(actor, mountId, query);
  }
}
