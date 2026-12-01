import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * Labels for the desktop app's storage tokens (contracts/desktop.md, "Agent and device labels").
 * Only a session made by desktop sign-in may send them; others get `400`.
 */
export class StorageTokenRequestDto {
  @ApiPropertyOptional({
    enum: ['claude-code', 'codex', 'antigravity'],
    description: 'The agent whose changes these are: puts `act` (Claude Code, Codex or Antigravity) in the token. Desktop sign-in sessions only.',
  })
  @IsOptional()
  @IsString()
  agent?: string;

  @ApiPropertyOptional({
    example: 'Alex’s Mac',
    description: 'The device the changes are made on (the `dev` claim): trimmed, 1 to 64 characters. Desktop sign-in sessions only.',
  })
  @IsOptional()
  @IsString()
  // Checked properly (trimmed length, characters) by storageTokenLabels; this only bounds the input.
  @MaxLength(256)
  device?: string;
}

export class StorageTokenDto {
  @ApiProperty({ description: 'Ed25519 JWT for the storage service (contracts/access-token.md).' })
  token: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'Refresh a minute before this.' })
  expiresAt: Date;

  @ApiProperty({ example: 'http://storage.otterflo.localhost:4300' })
  storageUrl: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    required: false,
    description: "The person's own My files, which the token names: for a signed-in session only (contracts/product-api.md, \"My files and From chats\").",
  })
  myFilesRootId?: string | null;
}

class JwkDto {
  @ApiProperty({ example: 'OKP' })
  kty: string;

  @ApiProperty({ example: 'Ed25519' })
  crv: string;

  @ApiProperty({ description: 'The public key, base64url.' })
  x: string;

  @ApiProperty()
  kid: string;

  @ApiProperty({ example: 'EdDSA' })
  alg: string;

  @ApiProperty({ example: 'sig' })
  use: string;
}

export class JwkSetDto {
  @ApiProperty({ type: JwkDto, isArray: true })
  keys: JwkDto[];
}

export class CreateMoveTicketDto {
  @ApiProperty({ format: 'uuid', description: 'The node to move.' })
  @IsUUID()
  nodeId: string;

  @ApiProperty({ format: 'uuid', description: 'The folder it moves into, in another team folder.' })
  @IsUUID()
  parentId: string;
}

export class MoveTicketDto {
  @ApiProperty({ description: 'Send it as `moveTicket` with the move: PATCH /v1/nodes/{nodeId} on the storage service.' })
  ticket: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'Tickets live 2 minutes.' })
  expiresAt: Date;
}
