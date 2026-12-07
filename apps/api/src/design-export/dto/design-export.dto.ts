import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';

/** Artboards one export draws at most (contracts/design.md). */
export const MAX_EXPORT_ARTBOARDS = 50;
/** What one export may answer or write, in all. */
export const MAX_EXPORT_BYTES = 100 * 1024 * 1024;

export const EXPORT_FORMATS = ['png', 'jpg', 'svg', 'pdf', 'slides'] as const;

export class ExportDesignDto {
  @ApiPropertyOptional({ type: [String], description: 'Artboard ids, in the order to export. Default: every artboard, in the Artboards panel order.' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_EXPORT_ARTBOARDS)
  @Matches(/^[a-z0-9]{8}$/, { each: true, message: 'Artboard ids are 8 characters, a to z and 0 to 9.' })
  artboards?: string[];

  @ApiProperty({ enum: EXPORT_FORMATS })
  @IsIn(EXPORT_FORMATS)
  format: (typeof EXPORT_FORMATS)[number];

  @ApiPropertyOptional({ enum: [1, 2, 3], default: 1, description: 'For png, jpg and slides.' })
  @IsOptional()
  @IsIn([1, 2, 3])
  scale?: 1 | 2 | 3;

  @ApiPropertyOptional({ description: 'A folder to save the files in, as you, instead of downloading them.', example: '/Marketing/projects/Spring launch/exports' })
  @IsOptional()
  @IsString()
  @Length(1, 4096)
  saveTo?: string;
}

export class ExportedFileDto {
  @ApiProperty({ example: '/Marketing/projects/Spring launch/exports/Instagram post@2x.png' }) path: string;
  @ApiProperty() nodeId: string;
}

export class ExportSavedDto {
  @ApiProperty({ type: ExportedFileDto, isArray: true }) files: ExportedFileDto[];
}
