import { ApiProperty } from '@nestjs/swagger';
import { IsDefined, IsIn, IsString, MaxLength, ValidateIf } from 'class-validator';
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from '../lib/uploads.js';

export class ItemIconDto {
  @ApiProperty({ format: 'uuid', description: 'The node the icon is on: a task file, a project or design folder, a team folder, any file or folder.' })
  nodeId: string;

  @ApiProperty({ example: '🎄', description: 'An emoji, `icon:<name>:<color>` or `upload:<id>` (contracts/icons-and-design-links.md).' })
  icon: string;
}

export class ItemIconsDto {
  @ApiProperty({ type: ItemIconDto, isArray: true })
  icons: ItemIconDto[];
}

export class SetIconDto {
  @ApiProperty({ type: String, nullable: true, example: 'icon:star:red', description: 'The icon; null clears it.' })
  @IsDefined({ message: 'icon is required: an icon, or null to clear it.' })
  @ValidateIf((body: SetIconDto) => body.icon !== null)
  @IsString()
  @MaxLength(64)
  icon: string | null;
}

export class SetIconResultDto {
  @ApiProperty({ format: 'uuid' })
  nodeId: string;

  @ApiProperty({ type: String, nullable: true })
  icon: string | null;

  @ApiProperty({ enum: ['task', 'project', 'design', 'team', 'table'], description: 'Where it was saved.' })
  savedIn: 'task' | 'project' | 'design' | 'team' | 'table';
}

export class UploadIconDto {
  @ApiProperty({ enum: UPLOAD_TYPES })
  @IsIn(UPLOAD_TYPES)
  mediaType: string;

  @ApiProperty({ description: 'The image, base64. At most 5 MB of image.' })
  @IsString()
  @MaxLength(Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 8)
  data: string;
}

export class UploadAuthorDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class IconUploadDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: UPLOAD_TYPES })
  mediaType: string;

  @ApiProperty({ description: 'The image route, absolute.' })
  url: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({ type: UploadAuthorDto, nullable: true })
  createdBy: UploadAuthorDto | null;
}

export class IconUploadsDto {
  @ApiProperty({ type: IconUploadDto, isArray: true })
  uploads: IconUploadDto[];
}
