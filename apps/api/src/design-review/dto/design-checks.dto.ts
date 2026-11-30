import { ApiProperty } from '@nestjs/swagger';

export class BrandKitStateDto {
  @ApiProperty({ example: '/General/Company/brand' })
  folder: string;

  @ApiProperty({ description: 'Whether the kit has a tokens.json the caller can read. Without one there are no brand checks.' })
  found: boolean;

  @ApiProperty({ type: String, nullable: true, example: '/General/Company/brand has no tokens.json yet.' })
  problem: string | null;
}

export class BrandWarningDto {
  @ApiProperty({ enum: ['off-brand-color', 'off-brand-font'] })
  kind: 'off-brand-color' | 'off-brand-font';

  @ApiProperty({ example: 'a1b2c3', description: 'The layer.' })
  oid: string;

  @ApiProperty({ example: '#3B82F6' })
  value: string;

  @ApiProperty({ example: 'var(--brand-primary)', description: 'The nearest kit color, or the kit font for that text.' })
  suggestion: string;
}

export class ArtboardWarningsDto {
  @ApiProperty({ example: 'k3f9x2ab' })
  artboard: string;

  @ApiProperty({ type: String, nullable: true, example: 'Instagram post' })
  name: string | null;

  @ApiProperty({ type: BrandWarningDto, isArray: true })
  warnings: BrandWarningDto[];
}

export class BrandChecksDto {
  @ApiProperty({ type: BrandKitStateDto })
  kit: BrandKitStateDto;

  @ApiProperty({ example: 0, description: 'Warnings across every artboard.' })
  warnings: number;

  @ApiProperty({ type: ArtboardWarningsDto, isArray: true, description: 'Every artboard, in the Artboards panel\'s order.' })
  byArtboard: ArtboardWarningsDto[];
}

export class SizeDto {
  @ApiProperty({ type: Number, nullable: true, example: 1080 })
  width: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 1080, description: 'Null when the artboard hugs its content.' })
  height: number | null;
}

export class SizeMismatchDto {
  @ApiProperty({ example: 'p0q1r2cd' })
  artboard: string;

  @ApiProperty({ type: String, nullable: true, example: 'Story' })
  name: string | null;

  @ApiProperty({ example: 'story' })
  preset: string;

  @ApiProperty({ type: SizeDto })
  expected: SizeDto;

  @ApiProperty({ type: SizeDto })
  actual: SizeDto;
}

export class SizeChecksDto {
  @ApiProperty({ example: 3, description: 'Artboards made from a preset that still have its size.' })
  ok: number;

  @ApiProperty({ example: 3, description: 'Artboards made from a preset.' })
  total: number;

  @ApiProperty({ type: SizeMismatchDto, isArray: true })
  mismatches: SizeMismatchDto[];
}

export class CommentChecksDto {
  @ApiProperty({ example: 2 })
  open: number;

  @ApiProperty({ example: 1 })
  resolved: number;
}

export class DesignChecksDto {
  @ApiProperty({ type: BrandChecksDto })
  brand: BrandChecksDto;

  @ApiProperty({ type: SizeChecksDto })
  sizes: SizeChecksDto;

  @ApiProperty({ type: CommentChecksDto, description: 'Comment threads on the design.' })
  comments: CommentChecksDto;
}
