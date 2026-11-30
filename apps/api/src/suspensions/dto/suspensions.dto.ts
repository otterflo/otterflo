import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';
import { MAX_REASON_LENGTH, SUSPENSION_SOURCES, type SuspensionSource } from '../../workspaces/lib/suspensions.js';

class SuspensionWorkspaceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Acme' })
  name: string;

  @ApiProperty({ example: 'acme' })
  slug: string;
}

class SuspensionPersonDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "Null for the host's command without `--by`." })
  userId: string | null;

  @ApiProperty({ example: 'Dana Brooks', description: "Their name then; \"the server's operator\" for the host's command without `--by`." })
  name: string;
}

/** A workspace's suspension (contracts/product-api.md, "Suspended workspaces"). */
export class SuspensionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: SuspensionWorkspaceDto })
  workspace: SuspensionWorkspaceDto;

  @ApiProperty({ example: 'Mining from its sandboxes', description: 'Why, in the admin\'s words. Never shown to members.' })
  reason: string;

  @ApiProperty({ type: String, format: 'date-time' })
  suspendedAt: Date;

  @ApiProperty({ type: SuspensionPersonDto })
  suspendedBy: SuspensionPersonDto;

  @ApiProperty({ enum: SUSPENSION_SOURCES, description: '`web`: a server admin, signed in; `host`: the API image\'s command.' })
  source: SuspensionSource;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  liftedAt: Date | null;

  @ApiProperty({ type: SuspensionPersonDto, nullable: true })
  liftedBy: SuspensionPersonDto | null;
}

/** `POST /v1/server/workspaces/:workspace/suspension`. */
export class SuspendWorkspaceDto {
  @ApiProperty({ example: 'Mining from its sandboxes', minLength: 1, maxLength: MAX_REASON_LENGTH })
  @Trim()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_REASON_LENGTH)
  reason: string;
}

/** `GET /v1/server/suspensions`. */
export class ListSuspensionsQuery {
  @ApiPropertyOptional({ enum: ['active', 'all'], default: 'active' })
  @IsOptional()
  @IsIn(['active', 'all'])
  status?: 'active' | 'all';
}
