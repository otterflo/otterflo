import { ApiProperty } from '@nestjs/swagger';
import { WorkspaceSummaryDto } from '../../workspaces/dto/workspaces.dto.js';
import { type View, VIEWS } from '../lib/view.js';

class MeUserDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;

  @ApiProperty({ example: 'alex@example.com' })
  email: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;
}

export class MeDto {
  @ApiProperty({ type: MeUserDto })
  user: MeUserDto;

  @ApiProperty({ type: WorkspaceSummaryDto, isArray: true })
  workspaces: WorkspaceSummaryDto[];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The session's active workspace. Informational: requests never act in it; each names its workspace.",
  })
  activeWorkspaceId: string | null;

  @ApiProperty({
    description:
      "Whether the caller is one of the server's admins (SERVER_ADMIN_EMAILS, else the oldest workspace's owners; hosted: only the listed ones), who see Settings › Server › Scoreboard. False with an API key.",
  })
  serverAdmin: boolean;

  @ApiProperty({ enum: VIEWS, description: '`detailed` while they have "More detail" on in the web app (PATCH /v1/me/settings), else `simple`. Always `simple` with an API key.' })
  view: View;
}
