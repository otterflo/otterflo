import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { Trim } from '../../common/dto/common.dto.js';

export class CreateApiKeyDto {
  @ApiProperty({ example: 'Claude Code on my laptop', minLength: 1, maxLength: 64 })
  @Trim()
  @IsString()
  @Length(1, 64)
  name: string;
}

export const API_KEY_SCOPES = ['mine', 'all'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

class ApiKeyAgentDto {
  @ApiProperty({ example: 'claude-code' })
  id: string;

  @ApiProperty({ example: 'Claude Code' })
  name: string;
}

class ApiKeyCreatorDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class ApiKeyDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Claude Code on my laptop' })
  name: string;

  @ApiProperty({ type: String, nullable: true, example: 'ofk_3f9a1b', description: "The key's first characters, to tell keys apart." })
  start: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastUsedAt: Date | null;

  @ApiProperty({
    type: ApiKeyAgentDto,
    nullable: true,
    description: 'The MCP client (agent) that last used the key, from its `clientInfo`. Null when it was last used over plain REST, or never.',
  })
  lastUsedBy: ApiKeyAgentDto | null;

  @ApiProperty({ type: ApiKeyCreatorDto, description: 'The person who made the key. It acts as them.' })
  createdBy: ApiKeyCreatorDto;
}

export class CreatedApiKeyDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Claude Code on my laptop' })
  name: string;

  @ApiProperty({ example: 'ofk_…', description: 'The key. Shown once; only a hash is stored.' })
  key: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}
