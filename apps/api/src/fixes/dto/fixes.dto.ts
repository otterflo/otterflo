import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class StartFixDto {
  @ApiProperty({
    example: '/Marketing/Tasks/MKT-12 Draft launch emails.md',
    maxLength: 4096,
    description: 'The file that reads as broken: a task file, project.md, a design\'s design.json, or an artboard.',
  })
  @IsString()
  @Length(1, 4096)
  path: string;
}

export class FixStartedDto {
  @ApiProperty({ format: 'uuid', description: 'The fix run (`kind: "fix"`). Follow it with `GET /v1/runs/:runId` or its events.' })
  runId: string;
}
