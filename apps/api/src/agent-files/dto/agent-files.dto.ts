import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const AGENT_FILE_TARGETS = ['folder', 'drive'] as const;

export class AgentFilesQueryDto {
  @ApiPropertyOptional({ enum: AGENT_FILE_TARGETS, default: 'folder', description: 'A workspace folder or a drive: "How this folder works" differs.' })
  @IsOptional()
  @IsIn(AGENT_FILE_TARGETS)
  target?: (typeof AGENT_FILE_TARGETS)[number];

  @ApiPropertyOptional({ example: "Alex's Mac", description: "The device the header names: 1 to 64 characters, as desktop sign-in's. Default: the desktop session's device." })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  device?: string;
}

export class AgentFileDto {
  @ApiProperty({ example: 'AGENTS.md', description: 'Relative to the root: `AGENTS.md`, `CLAUDE.md`, and `.otterflo/MAP.md` when the map does not fit in AGENTS.md.' })
  path: string;

  @ApiProperty({ description: 'The whole file, starting with the generated marker line.' })
  content: string;
}

export class AgentFilesDto {
  @ApiProperty({ example: 1764327840000, description: "The person's generation in the workspace: it grows whenever something that changes their files changes." })
  generation: number;

  @ApiProperty({ example: '2026-11-28T10:04:00.000Z' })
  builtAt: string;

  @ApiProperty({ type: [AgentFileDto] })
  files: AgentFileDto[];

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'object' },
    description:
      "The person's skills, copied by the app into the root's .claude/skills/<name>/ and .agents/skills/<name>/ (contracts/skills.md, \"On a Mac\"): " +
      '`{ id, name, title, scope, where, path, workspace, skillMd, files: [{ path, nodeId, version, size, content? }] }`. Left out when skills can\'t be read right now: the app keeps the copies it has.',
  })
  skills?: unknown[];
}
