import { Body, Controller, Param, Post, Res, StreamableFile } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { ExportDesignDto, ExportSavedDto } from '../dto/design-export.dto.js';
import { attachment } from '../lib/export-names.js';
import { DesignExportService } from '../services/design-export.service.js';

@ApiTags('Designs')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/designs/:nodeId/export')
export class DesignExportController {
  constructor(private readonly exports: DesignExportService) {}

  @Post()
  @ApiOperation({
    summary: 'Export a design',
    description:
      'png, jpg, svg, pdf (a page per artboard) or slides (a .pptx, an artboard per 16:9 slide). Live values are drawn as you see them, masked where they are masked for you: ' +
      'anyone who can open the export sees those values. Without saveTo: 200 and the file (several images come as a zip). ' +
      'With saveTo: 201 and the files written there as you, named <artboard name>.<ext>, with @2x or @3x, and " 2" when a name is taken. At most 50 artboards and 100 MiB.',
  })
  @ApiProduces('image/png', 'image/jpeg', 'image/svg+xml', 'application/pdf', 'application/zip', 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
  @ApiOkResponse({ description: 'The file, as an attachment.' })
  @ApiCreatedResponse({ type: ExportSavedDto, description: 'With saveTo: the files written.' })
  @ApiForbiddenResponse({ type: ErrorResponse })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: 'The renderer is busy, unreachable or not set up.' })
  async export(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('nodeId') nodeId: string,
    @Body() body: ExportDesignDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile | ExportSavedDto> {
    const answer = await this.exports.export(actor, id, nodeId, body);
    res.setHeader('Cache-Control', 'no-store');
    if (answer.kind === 'saved') {
      res.status(201);
      return { files: answer.files };
    }
    res.status(200);
    res.setHeader('Content-Type', answer.mediaType);
    res.setHeader('Content-Disposition', attachment(answer.name));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(answer.bytes);
  }
}
