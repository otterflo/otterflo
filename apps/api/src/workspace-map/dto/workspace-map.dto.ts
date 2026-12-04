import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MAX_DEPTH } from '../services/workspace-map.service.js';

export const MAP_FORMATS = ['json', 'markdown'] as const;

export class WorkspaceMapQueryDto {
  @ApiPropertyOptional({ example: '/Marketing', default: '/', description: 'A folder. Names compare without case.' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  path?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_DEPTH, description: 'Levels of children. JSON: default 3. Markdown: as deep as the size cap allows.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_DEPTH)
  depth?: number;

  @ApiPropertyOptional({ enum: MAP_FORMATS, default: 'json', description: '`markdown`: the inline map under `path`, as `text/markdown`.' })
  @IsOptional()
  @IsIn(MAP_FORMATS)
  format?: (typeof MAP_FORMATS)[number];
}

export class MapCountsDto {
  @ApiProperty() folders: number;
  @ApiProperty() files: number;
  @ApiProperty() documents: number;
  @ApiProperty() tasks: number;
  @ApiProperty({ description: 'Designs (folders holding design.json), each counted once.' }) designs: number;
  @ApiProperty() code: number;
  @ApiProperty() data: number;
  @ApiProperty() images: number;
  @ApiProperty() media: number;
  @ApiProperty() other: number;
}

export class MapActivityDto {
  @ApiProperty({ type: String, format: 'date-time' }) at: string;
  @ApiProperty({ example: 'Claude Code for Alex Morgan' }) by: string;
}

export class MapNoteDto {
  @ApiProperty({ example: 'AGENTS.md' }) file: string;
  @ApiProperty({ type: String, isArray: true }) lines: string[];
}

export class MapKeyFileDto {
  @ApiProperty({ example: 'README.md' }) name: string;
  @ApiProperty({ type: Number, nullable: true }) size: number | null;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: string;
}

export class MapTeamDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'Marketing' }) name: string;
  @ApiProperty({ example: 'MKT' }) key: string;
}

export class MapDatabaseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'Orders' }) name: string;
  @ApiProperty({ example: 'postgres' }) kind: string;
  @ApiProperty({ example: 'ready' }) status: string;
  @ApiProperty({ description: 'Tables and views the last introspection found.' }) tables: number;
}

export class MapRepoDto {
  @ApiProperty({ example: 'acme/web' }) repo: string;
  @ApiProperty({ type: String, nullable: true, example: 'main' }) defaultBranch: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'pnpm build' }) build: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'pnpm test' }) test: string | null;
}

export class MapFolderDto {
  @ApiProperty({ enum: ['folder', 'repo'] }) kind: 'folder' | 'repo';
  @ApiProperty({ example: 'Marketing', description: '"" for the top of the workspace.' }) name: string;
  @ApiProperty({ example: '/Marketing' }) path: string;
  @ApiProperty({ type: MapTeamDto, nullable: true, description: 'The team whose folder it is in; null for "/".' }) team: MapTeamDto | null;
  @ApiProperty({ description: 'It holds a project.md.' }) project: boolean;
  @ApiProperty({ type: MapCountsDto, description: 'Everything below it, at every depth.' }) counts: MapCountsDto;
  @ApiProperty({ description: 'Bytes of every file below it.' }) size: number;
  @ApiProperty({ type: MapActivityDto, nullable: true }) lastActivity: MapActivityDto | null;
  @ApiProperty({ type: MapNoteDto, nullable: true, description: 'The first lines of its AGENTS.md, else its README.md.' }) note: MapNoteDto | null;
  @ApiProperty({ type: MapKeyFileDto, isArray: true }) keyFiles: MapKeyFileDto[];
  @ApiProperty({ type: MapDatabaseDto, isArray: true, description: 'Data sources mounted in it (team folders only).' }) databases: MapDatabaseDto[];
  @ApiProperty({ type: MapRepoDto, nullable: true, description: 'For `kind: "repo"`.' }) repo: MapRepoDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'Reserved for a one-line summary later; always null.' }) summary: null;
  @ApiProperty({ type: () => MapFolderDto, isArray: true, nullable: true, description: 'Null below `depth`.' }) children: MapFolderDto[] | null;
}

export class WorkspaceMapDto {
  @ApiProperty({ example: '/Marketing' }) path: string;
  @ApiProperty({ example: 3 }) depth: number;
  @ApiProperty({ type: String, format: 'date-time' }) builtAt: string;
  @ApiProperty({ example: '1042', description: 'The storage cursor the map was built at.' }) cursor: string;
  @ApiProperty({ description: 'The answer stopped at 2,000 folders.' }) truncated: boolean;
  @ApiProperty({ type: MapFolderDto }) folder: MapFolderDto;
}
