import { ApiProperty } from '@nestjs/swagger';
import { WorkspaceSummaryDto } from '../../workspaces/dto/workspaces.dto.js';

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

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The session's active workspace. Informational: requests never act in it; each names its workspace.",
  })
  activeWorkspaceId: string | null;
}
