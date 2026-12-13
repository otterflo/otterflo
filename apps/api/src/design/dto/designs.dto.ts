import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { TEMPLATES } from '@otterflo/design';
import { Trim } from '../../common/dto/common.dto.js';

const TEMPLATE_IDS = TEMPLATES.map((template) => template.id);
const KINDS = ['ui', 'cad', 'pcb'] as const;

export class CreateDesignDto {
  @ApiProperty({ example: '/Marketing/Projects/Spring launch', description: 'The folder to make the design in. It must exist.' })
  @Trim()
  @IsString()
  @Length(1, 4096)
  folder: string;

  @ApiProperty({ example: 'Social posts', description: "The new folder's name. design.json inside it makes it a design; a `.design` ending is dropped." })
  @Trim()
  @IsString()
  @Length(1, 240)
  name: string;

  @ApiPropertyOptional({ enum: TEMPLATE_IDS, description: 'The template to start from (HTML designs only). Without one the design has no artboards.' })
  @IsOptional()
  @IsIn(TEMPLATE_IDS)
  template?: string;

  @ApiPropertyOptional({
    enum: KINDS,
    default: 'ui',
    description:
      'What to make (contracts/design.md, "Kinds"): `ui`, an HTML design of artboards; `cad`, a CAD model (design.json, model.js, params.json); ' +
      '`pcb`, a circuit board (design.json, circuit.js, layout.json). A CAD model or a circuit board takes no template.',
  })
  @IsOptional()
  @IsIn(KINDS)
  kind?: (typeof KINDS)[number];
}

export class DesignArtboardDto {
  @ApiProperty({ example: 'k3f9x2ab' })
  id: string;

  @ApiProperty({ example: 'Instagram post', nullable: true, type: String })
  name: string | null;

  @ApiProperty({ example: 'instagram-post', nullable: true, type: String })
  preset: string | null;

  @ApiProperty({ example: 1080, nullable: true, type: Number })
  width: number | null;

  @ApiProperty({ example: 1080, nullable: true, type: Number })
  height: number | null;

  @ApiProperty({ example: 0 })
  x: number;

  @ApiProperty({ example: 0 })
  y: number;

  @ApiProperty({ description: "The artboard file's node id." })
  nodeId: string;
}

export class DesignCreatedDto {
  @ApiProperty({ description: "The design folder's node id." })
  nodeId: string;

  @ApiProperty({ example: '/Marketing/Projects/Spring launch/Social posts' })
  path: string;

  @ApiProperty({ enum: KINDS, example: 'ui', description: 'What it is: an HTML design (`ui`), a CAD model (`cad`) or a circuit board (`pcb`).' })
  kind: (typeof KINDS)[number];

  @ApiProperty({ type: DesignArtboardDto, isArray: true, description: 'Its artboards: none for a CAD model or a circuit board.' })
  artboards: DesignArtboardDto[];

  @ApiProperty({ type: String, isArray: true, example: ['design.json', 'model.js', 'params.json'], description: "The files written at the design's top: a CAD model's or a circuit board's starter files. Empty for an HTML design." })
  files: string[];
}
