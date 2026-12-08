import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { TEMPLATES } from '@otterflo/design';
import { Trim } from '../../common/dto/common.dto.js';
import { TASK_STATUSES } from '../../tasks/lib/task-file.js';

const TEMPLATE_IDS = TEMPLATES.map((template) => template.id);

export class LinkedDesignDto {
  @ApiProperty({ format: 'uuid', description: "The design's folder." })
  nodeId: string;

  @ApiProperty({ example: '/Sales/projects/Holiday drop/Holiday carousel' })
  path: string;

  @ApiProperty({ example: 'Holiday carousel' })
  name: string;

  @ApiProperty({ enum: ['link', 'request'], description: "`request`: the task's front matter `design:` (a design request)." })
  kind: 'link' | 'request';
}

export class LinkedDesignsDto {
  @ApiProperty({ type: LinkedDesignDto, isArray: true })
  designs: LinkedDesignDto[];
}

export class LinkDesignDto {
  @ApiProperty({ example: '/Sales/projects/Holiday drop/Holiday carousel', description: "A design folder's path or node id." })
  @Trim()
  @IsString()
  @Length(1, 4096)
  design: string;
}

export class NewLinkedDesignDto {
  @ApiProperty({ example: 'Draft holiday captions', description: "The new design's folder name." })
  @Trim()
  @IsString()
  @Length(1, 240)
  name: string;

  @ApiPropertyOptional({ enum: TEMPLATE_IDS })
  @IsOptional()
  @IsIn(TEMPLATE_IDS)
  template?: string;
}

export class NewLinkedDesignResultDto {
  @ApiProperty({ type: LinkedDesignDto })
  design: LinkedDesignDto;

  @ApiProperty({ type: LinkedDesignDto, isArray: true })
  designs: LinkedDesignDto[];
}

export class LinkedTaskDto {
  @ApiProperty({ example: 'HC-12' })
  id: string;

  @ApiProperty({ example: 'Draft holiday captions' })
  title: string;

  @ApiProperty({ enum: TASK_STATUSES, nullable: true })
  status: string | null;

  @ApiProperty({ format: 'uuid', description: "The task's file." })
  nodeId: string;

  @ApiProperty({ example: '/Sales/projects/Holiday drop/tasks/HC-12 Draft holiday captions.md' })
  path: string;

  @ApiProperty({ type: String, nullable: true })
  icon: string | null;
}

export class LinkedTasksDto {
  @ApiProperty({ type: LinkedTaskDto, isArray: true })
  tasks: LinkedTaskDto[];
}
