import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsObject, IsOptional } from 'class-validator';
import { POLICY_MODES, type PolicyMode } from '../lib/policy.js';

/** `PUT …/plugin-policy/mode`. */
export class SetPolicyModeDto {
  @ApiPropertyOptional({ enum: POLICY_MODES, description: '`any`: every app unless turned off. `approved`: only approved apps; switching to it keeps every app in use allowed.' })
  @IsOptional()
  @IsIn([...POLICY_MODES])
  mode?: PolicyMode;

  @ApiPropertyOptional({ description: 'Whether the desktop app may add local MCP servers (default true).' })
  @IsOptional()
  @IsBoolean()
  allowLocal?: boolean;
}

/** `PUT …/plugin-policy/apps/:key`. */
export class SetPolicyAppDto {
  @ApiPropertyOptional({ description: 'Whether teams can use it. Not allowed: its accounts pause and nobody can connect it.' })
  @IsOptional()
  @IsBoolean()
  allowed?: boolean;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'object', nullable: true, properties: { kind: { type: 'string', enum: ['lock', 'floor'] }, rule: { type: 'string', enum: ['allowed', 'needs_approval', 'ask', 'off'] } } },
    description: 'By API id: a lock (the rule for every account) or a floor (the least strict rule an account may have); null: each account decides again.',
    example: { 'hubspot.emails.send': { kind: 'lock', rule: 'off' }, 'hubspot.contacts.create': { kind: 'floor', rule: 'ask' } },
  })
  @IsOptional()
  @IsObject()
  tools?: Record<string, unknown>;
}
