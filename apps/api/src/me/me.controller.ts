import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { type Actor, CurrentActor } from '../auth/actor.js';
import { WorkspaceSummaryDto } from '../workspaces/workspaces.dto.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';

class MeUserDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Priya Shah' })
  name: string;

  @ApiProperty({ example: 'priya@example.com' })
  email: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;
}

export class MeDto {
  @ApiProperty({ type: MeUserDto })
  user: MeUserDto;

  @ApiProperty({ type: WorkspaceSummaryDto, isArray: true })
  workspaces: WorkspaceSummaryDto[];

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The session's active workspace." })
  activeWorkspaceId: string | null;
}

@ApiTags('Me')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/me')
export class MeController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  @ApiOperation({ summary: 'The signed-in person, their workspaces and the active one' })
  @ApiOkResponse({ type: MeDto })
  async me(@CurrentActor() actor: Actor): Promise<MeDto> {
    const workspaces = await this.workspaces.listForActor(actor);
    const active = workspaces.some((w) => w.id === actor.activeWorkspaceId) ? actor.activeWorkspaceId : null;
    return {
      user: { id: actor.userId, name: actor.name, email: actor.email, image: actor.image },
      workspaces,
      activeWorkspaceId: active,
    };
  }
}
