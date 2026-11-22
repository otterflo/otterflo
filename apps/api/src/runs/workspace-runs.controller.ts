import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { type Actor, CurrentActor } from '../auth/actor.js';
import { ErrorResponse } from '../common/dto.js';
import { RunDto } from './runs.dto.js';
import { RunsService } from './runs.service.js';

export class ListRunsQueryDto {
  @ApiPropertyOptional({
    example: 'active',
    description: '`active` (queued, running or waiting for an approval), `all`, or statuses separated by commas. Default all.',
  })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

@ApiTags('Agents')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/runs')
export class WorkspaceRunsController {
  constructor(private readonly runs: RunsService) {}

  @Get()
  @ApiOperation({
    summary: "The workspace's runs, for owners and admins",
    description:
      'Newest first. Owners and admins see every run, so they can stop one that runs away. Someone else\'s chat runs come with ' +
      '`contentHidden: true`: their agent, status and cost, but not their summary, files or events.',
  })
  @ApiOkResponse({ type: RunDto, isArray: true })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Members see their runs in their chats and tasks instead.' })
  list(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: ListRunsQueryDto): Promise<RunDto[]> {
    return this.runs.list(actor, id, query);
  }
}
