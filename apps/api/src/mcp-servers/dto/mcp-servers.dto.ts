import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { PLUGIN_RULES } from '../../plugins/lib/abilities.js';
import { UsedByEntryDto } from '../../plugins/dto/plugins.dto.js';
import { SERVER_AUTHS, SERVER_SHARINGS } from '../lib/servers.js';

/** POST /v1/workspaces/:id/mcp-servers/check (P21's Check server). */
export class CheckServerDto {
  @ApiProperty({ example: 'https://mcp.acmecrm.example/mcp', description: 'The server’s Streamable HTTP address: https, on the public internet.' })
  @IsString()
  @MaxLength(2000)
  url: string;

  @ApiPropertyOptional({ enum: SERVER_AUTHS, description: 'What the form has picked; `oauth` also looks for a sign-in on a server that lists its tools without one.' })
  @IsOptional()
  @IsIn(SERVER_AUTHS)
  auth?: (typeof SERVER_AUTHS)[number];

  @ApiPropertyOptional({ description: 'A key to list its tools with. Used for this check only: never kept.' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  key?: string;

  @ApiPropertyOptional({ example: 'Authorization', description: 'The header the key goes in (`Authorization` sends `Bearer <key>`).' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  keyHeader?: string;
}

/** POST /v1/workspaces/:id/mcp-servers (P21's Add). */
export class AddServerDto extends CheckServerDto {
  @ApiProperty({ example: 'Acme CRM', description: 'One line, 1 to 60 characters, unique among the workspace’s custom plugins in any case (409 `name_taken`).' })
  @IsString()
  @MaxLength(400)
  name: string;

  @ApiProperty({ enum: SERVER_AUTHS })
  @IsIn(SERVER_AUTHS)
  declare auth: (typeof SERVER_AUTHS)[number];

  @ApiProperty({ enum: SERVER_SHARINGS, description: '`shared`: one sign-in the folders use. `each_person`: each person signs in. `only_me`: the caller’s alone.' })
  @IsIn(SERVER_SHARINGS)
  sharing: (typeof SERVER_SHARINGS)[number];

  @ApiPropertyOptional({ type: [UsedByEntryDto], description: 'Required for `shared` and `each_person` (a member: teams they are in); refused for `only_me`.' })
  @IsOptional()
  @IsArray()
  usedBy?: UsedByEntryDto[];

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string', enum: [...PLUGIN_RULES] }, description: 'Rules for the tools Check server found, by tool name.' })
  @IsOptional()
  @IsObject()
  tools?: Record<string, string>;
}

/** PATCH /v1/mcp-servers/:id. */
export class UpdateServerDto {
  @ApiPropertyOptional({ example: 'Acme CRM' })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  name?: string;

  @ApiPropertyOptional({ enum: SERVER_SHARINGS, description: 'Changing it signs everyone out, except people keeping their own sign-in between each person and only me.' })
  @IsOptional()
  @IsIn(SERVER_SHARINGS)
  sharing?: (typeof SERVER_SHARINGS)[number];

  @ApiPropertyOptional({ type: [UsedByEntryDto] })
  @IsOptional()
  @IsArray()
  usedBy?: UsedByEntryDto[];

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string', enum: [...PLUGIN_RULES], nullable: true },
    description: 'Rules by tool name; null puts a tool back on its starting rule. An owner or admin turning a waiting tool on reviews it.',
  })
  @IsOptional()
  @IsObject()
  toolRules?: Record<string, string | null>;
}

/** POST /v1/mcp-servers/:id/connect. */
export class ConnectServerDto {
  @ApiPropertyOptional({ description: 'For a server that signs in with a key: it must list the server’s tools. Sealed; never returned or logged.' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  key?: string;
}

/** POST /v1/mcp-servers/:id/tools/review. */
export class ReviewToolsDto {
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string', enum: [...PLUGIN_RULES] }, example: { export_contacts: 'off', create_invoice: 'ask' } })
  @IsObject()
  tools: Record<string, string>;
}

/** POST /v1/mcp-servers/:id/approval. */
export class ServerApprovalDto {
  @ApiProperty({ enum: ['approve', 'decline'] })
  @IsIn(['approve', 'decline'])
  decision: 'approve' | 'decline';
}
