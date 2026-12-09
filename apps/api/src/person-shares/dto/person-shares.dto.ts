import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, IsUUID } from 'class-validator';
import { SHARE_LEVELS, type ShareLevel } from '../lib/person-shares.js';

export class PutShareDto {
  @ApiProperty({ format: 'uuid', description: "The item: a node of the caller's own My files (not My files itself)." })
  @IsUUID()
  nodeId: string;

  @ApiProperty({ format: 'uuid', description: 'Another member of the workspace.' })
  @IsString()
  userId: string;

  @ApiProperty({ enum: SHARE_LEVELS })
  @IsIn([...SHARE_LEVELS])
  level: ShareLevel;
}

export class ShareDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;

  @ApiProperty({ enum: SHARE_LEVELS })
  level: ShareLevel;

  @ApiProperty({ type: String, format: 'date-time' })
  sharedAt: string;
}

export class SharePersonDto {
  @ApiProperty({ format: 'uuid' })
  shareId: string;

  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;

  @ApiProperty({ enum: SHARE_LEVELS })
  level: ShareLevel;

  @ApiProperty({ type: String, format: 'date-time' })
  sharedAt: string;
}

export class SharedByMeDto {
  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ type: [SharePersonDto], description: 'By name.' })
  people: SharePersonDto[];
}

export class SharedByMeListDto {
  @ApiProperty({ type: [SharedByMeDto] })
  items: SharedByMeDto[];
}

class SharerDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Sam Taylor' })
  name: string;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;
}

export class SharedWithMeDto {
  @ApiProperty({ format: 'uuid' })
  shareId: string;

  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ format: 'uuid', description: "Its owner's My files." })
  rootId: string;

  @ApiProperty({ enum: ['file', 'folder'] })
  kind: 'file' | 'folder';

  @ApiProperty({ example: 'Q1 pitch notes.md' })
  name: string;

  @ApiProperty({ type: String, nullable: true, example: 'text/markdown' })
  mediaType: string | null;

  @ApiProperty({ example: 'Q1 pitch notes.md', description: 'Its name for the caller, unique among theirs: on a clash, "Offsite plan (Sam Taylor).md".' })
  as: string;

  @ApiProperty({ example: '/Shared with you/Q1 pitch notes.md' })
  path: string;

  @ApiProperty({ enum: SHARE_LEVELS })
  level: ShareLevel;

  @ApiProperty({ type: SharerDto })
  sharedBy: SharerDto;

  @ApiProperty({ type: String, format: 'date-time' })
  sharedAt: string;
}

export class SharedWithMeListDto {
  @ApiProperty({ type: [SharedWithMeDto], description: 'Newest share first.' })
  items: SharedWithMeDto[];
}

export class StopSharingDto {
  @ApiProperty({ example: 3, description: 'How many shares ended.' })
  removed: number;
}

export class ItemTokenDto {
  @ApiProperty()
  token: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: Date;

  @ApiProperty()
  storageUrl: string;
}
