import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { TOOL_RULE_VALUES, type ToolRuleValue } from '../entities/tool-rule.entity.js';
import { TOOL_GROUPS, type ToolGroupId } from '../lib/tool-catalog.js';

/** A tool name (`write_file`, `shell`), or `*` for every tool without a rule of its own. */
export const TOOL_NAME_PATTERN = /^(\*|[A-Za-z0-9][A-Za-z0-9_.-]{0,63})$/;

export class SetToolRuleDto {
  @ApiProperty({ example: 'write_file', description: 'A tool name, or `*` for every tool without a rule of its own (workspace rules only).' })
  @IsString()
  @Matches(TOOL_NAME_PATTERN, { message: 'tool must be a tool name such as write_file, or *' })
  tool: string;

  @ApiProperty({
    enum: TOOL_RULE_VALUES,
    description: 'Allowed runs the tool, Ask waits for an approval, Off never offers it. `webfetch` takes only Allowed or Off.',
  })
  @IsIn(TOOL_RULE_VALUES)
  rule: ToolRuleValue;

  @ApiPropertyOptional({ description: "True: the caller's own rule, which wins over the workspace's (except Off). False: the workspace's rule (owners and admins).", default: false })
  @IsOptional()
  @IsBoolean()
  personal?: boolean;
}

export class ToolRuleDto {
  @ApiProperty({ example: 'write_file' })
  tool: string;

  @ApiProperty({ enum: TOOL_RULE_VALUES })
  rule: ToolRuleValue;

  @ApiProperty({ description: "True for the caller's own rule." })
  personal: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}

export class ToolGroupDto {
  @ApiProperty({
    enum: TOOL_GROUPS.map((group) => group.id),
    example: 'read',
    description: 'In the order the page shows them: read, write, move, restore, tasks, shell, code, web.',
  })
  id: ToolGroupId;

  @ApiProperty({ example: 'Read files and tasks' })
  title: string;
}

export class ToolInfoDto {
  @ApiProperty({ example: 'shell', description: 'The rule key.' })
  tool: string;

  @ApiProperty({ example: 'Run commands' })
  title: string;

  @ApiProperty({
    enum: ['otterflo', 'sandbox'],
    description: "`otterflo`: the workspace's MCP tools (files and tasks). `sandbox`: a coding agent's own tools, inside its sandbox.",
  })
  source: 'otterflo' | 'sandbox';

  @ApiProperty({ description: 'Tools that only read run by default, and so do the ones in ALLOW_BY_DEFAULT (posting to people, editing designs); every other tool asks.' })
  readOnly: boolean;

  @ApiPropertyOptional({ example: 'read', description: 'Without a rule of its own, the tool follows this tool\'s rule.' })
  follows?: string;

  @ApiPropertyOptional({ example: 'Lead gen', description: "A built-in lookup's category, for the `lookups` group's subheads (contracts/lookups.md, \"Rules\")." })
  category?: string;

  @ApiProperty({
    type: ToolGroupDto,
    description: "Its group on the agent rules page. `tools` comes by group, in the page's order; groups without tools don't appear.",
  })
  group: ToolGroupDto;

  @ApiProperty({
    enum: TOOL_RULE_VALUES,
    example: 'ask',
    description: 'Its rule when nothing is set (no rule of its own, no `*`): read-only tools Allowed, webfetch Off, every other tool Ask.',
  })
  default: ToolRuleValue;

  @ApiProperty({
    enum: TOOL_RULE_VALUES,
    isArray: true,
    example: ['allowed', 'ask', 'off'],
    description: 'The rules it can be set to. webfetch takes Allowed or Off only, and a `*` of Ask makes it Off.',
  })
  takes: ToolRuleValue[];
}

class ToolRuleOverrideUserDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;
}

/** Someone else's personal rule, as owners and admins see it. Read only. */
export class ToolRuleOverrideDto {
  @ApiProperty({ example: 'write_file' })
  tool: string;

  @ApiProperty({ enum: TOOL_RULE_VALUES })
  rule: ToolRuleValue;

  @ApiProperty({ type: ToolRuleOverrideUserDto })
  user: ToolRuleOverrideUserDto;
}

export class ToolRulesDto {
  @ApiProperty({ type: ToolRuleDto, isArray: true, description: "The workspace's rules." })
  workspace: ToolRuleDto[];

  @ApiProperty({ type: ToolRuleDto, isArray: true, description: "The caller's own rules (from Always allow, or set here)." })
  personal: ToolRuleDto[];

  @ApiProperty({ example: 'Read-only tools are allowed, searching and reading the web runs, a sandbox\'s own internet access is off, posting to people, editing designs and Fix with agent are allowed, and every other tool asks.', description: 'What happens to a tool with no rule.' })
  defaults: string;

  @ApiProperty({
    type: ToolInfoDto,
    isArray: true,
    description: 'The tools rules apply to: the Otterflo MCP tools and the sandbox tools coding agents use. Other names (MCP tools of plugins) work too.',
  })
  tools: ToolInfoDto[];

  @ApiPropertyOptional({
    type: ToolRuleOverrideDto,
    isArray: true,
    description: "Owners and admins only: the other members' personal rules, read only. Left out for members.",
  })
  overrides?: ToolRuleOverrideDto[];
}
