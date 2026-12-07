import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { RUN_MODES, type RunMode } from '../../runs/lib/run-types.js';
import { APP_CLIENT_AGENTS } from '../lib/app-clients.js';
import { CLIENT_KINDS, type ClientKind } from '../lib/connection-types.js';

export const CONNECTION_SCOPES = ['mine', 'all'] as const;
export type ConnectionScope = (typeof CONNECTION_SCOPES)[number];

export class ConnectionAgentDto {
  @ApiProperty({ type: String, nullable: true, example: 'claude-code', description: "The agent registry's id, or null for an agent it doesn't know." })
  id: string | null;

  @ApiProperty({ example: 'Claude Code' })
  name: string;

  @ApiProperty({ type: String, nullable: true, example: 'claude-code', description: "The registry's logo, or null." })
  logo: string | null;
}

export class ConnectionClientDto {
  @ApiProperty({ description: "The OAuth client's id." })
  id: string;

  @ApiProperty({ enum: CLIENT_KINDS, description: '`app`: made by the Otterflo app; `metadata`: a Client ID Metadata Document; `registered`: registered by the agent.' })
  kind: ClientKind;

  @ApiProperty({ type: String, nullable: true, example: 'claude.ai', description: 'Where a client the app didn’t make comes from.' })
  host: string | null;
}

export class ConnectionPersonDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class AgentConnectionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: ConnectionAgentDto })
  agent: ConnectionAgentDto;

  @ApiProperty({ type: String, nullable: true, example: 'Alex’s Mac' })
  device: string | null;

  @ApiProperty({ type: ConnectionClientDto })
  client: ConnectionClientDto;

  @ApiProperty({ enum: RUN_MODES })
  mode: RunMode;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastUsedAt: Date | null;

  @ApiProperty({ type: ConnectionPersonDto })
  person: ConnectionPersonDto;
}

export class UpdateAgentConnectionDto {
  @ApiPropertyOptional({ example: 'Alex’s Mac', description: 'The device the connection is labeled with, 1 to 64 characters.' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  device?: string;

  @ApiPropertyOptional({ enum: RUN_MODES, description: "The connection's mode, at most the workspace's `maxRunMode`." })
  @IsOptional()
  @IsIn(RUN_MODES)
  mode?: RunMode;
}

export class CreateAgentClientDto {
  @ApiProperty({ enum: APP_CLIENT_AGENTS, example: 'claude-code' })
  @IsIn(APP_CLIENT_AGENTS)
  agent: string;

  @ApiProperty({ example: 'Alex’s Mac', description: 'The device, as the app names it: 1 to 64 characters.' })
  @IsString()
  @MaxLength(256)
  device: string;
}

export class AgentClientDto {
  @ApiProperty({ description: 'The client id the pointer file names.' })
  clientId: string;

  @ApiProperty({ example: 'claude-code' })
  agent: string;

  @ApiProperty({ example: 'Alex’s Mac' })
  device: string;

  @ApiProperty({ type: [String], example: ['http://localhost:47312/callback', 'http://127.0.0.1:47312/callback'] })
  redirectUris: string[];

  @ApiProperty({ type: Number, nullable: true, example: 47312, description: 'The callback port the pointer file names, or null when the agent’s is fixed.' })
  callbackPort: number | null;

  @ApiProperty({ enum: ['waiting', 'signedIn'], description: '`signedIn` once the agent has signed in with it.' })
  state: 'waiting' | 'signedIn';
}

export class AgentClientTokenDto {
  @ApiProperty({ description: 'A 10-minute access token for the workspace’s MCP address, as an OAuth sign-in gives. No refresh token: the app asks again.' })
  accessToken: string;

  @ApiProperty({ example: 1796342400, description: 'When it ends, in unix seconds.' })
  expiresAt: number;
}

export class ConsentWorkspaceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Acme' })
  name: string;

  @ApiProperty({ example: 'acme' })
  slug: string;
}

export class ConsentClientDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ example: 'Claude Code', description: 'The registry’s name for a known agent, else the client’s own (its claim).' })
  name: string;

  @ApiProperty({ type: ConnectionAgentDto, nullable: true })
  agent: ConnectionAgentDto | null;

  @ApiProperty({ enum: CLIENT_KINDS })
  kind: ClientKind;

  @ApiProperty({ type: String, nullable: true, example: 'claude.ai', description: 'A metadata document’s host, or the redirect’s.' })
  host: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'localhost:47312', description: 'Where it calls back: always shown.' })
  redirectHost: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Alex’s Mac', description: 'For a client the app made: its device ("Set up by the Otterflo app on Alex’s Mac").' })
  madeByAppOn: string | null;
}

export class ConsentInfoDto {
  @ApiProperty({ type: ConsentClientDto })
  client: ConsentClientDto;

  @ApiProperty({ type: ConsentWorkspaceDto, nullable: true, description: 'The workspace the address names; null for `/mcp`, which takes a pick from `workspaces`.' })
  workspace: ConsentWorkspaceDto | null;

  @ApiProperty({ type: [ConsentWorkspaceDto], description: 'For `/mcp`: the person’s workspaces, the last active first. Empty otherwise.' })
  workspaces: ConsentWorkspaceDto[];

  @ApiProperty({ type: String, nullable: true, description: 'The device already known for this connection (an app-made client’s, or a sign-in before).' })
  device: string | null;

  @ApiProperty({ type: [String], description: 'The person’s devices that signed in to the Otterflo app, for "Which computer is this?".' })
  deviceSuggestions: string[];
}

export class PrepareConsentDto {
  @ApiProperty({ description: 'Better Auth’s signed query, as the consent page got it.' })
  @IsString()
  @MaxLength(8192)
  oauthQuery: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The workspace picked, for `/mcp`.' })
  @IsOptional()
  @IsUUID()
  workspaceId?: string;

  @ApiPropertyOptional({ example: 'Alex’s Mac', description: 'For a client the app didn’t make: "Which computer is this?", 1 to 64 characters.' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  device?: string;
}

export class PreparedConsentDto {
  @ApiProperty({ format: 'uuid', description: 'The connection the consent will be for. Next: POST /api/auth/oauth2/continue, then /oauth2/consent.' })
  connectionId: string;
}
