import { Injectable } from '@nestjs/common';
import { type DesignToolsOptions, DesignToolsService } from '../../design/services/design-tools.service.js';
import { withActivity } from '../../design-data/lib/activity.js';
import type { DesignScreenshotToolset } from '../lib/screenshot-tool.js';
import { DesignExportService } from './design-export.service.js';

/** design_screenshot for one caller, through the design tools' storage session (a task run's reaches its team only). */
@Injectable()
export class DesignScreenshotToolsService {
  constructor(
    private readonly designTools: DesignToolsService,
    private readonly exports: DesignExportService,
  ) {}

  for(options: DesignToolsOptions): DesignScreenshotToolset {
    const open = this.designTools.for(options);
    return {
      screenshot: async (input) => {
        const context = await open();
        const design = await context.files.resolve(input.path);
        return withActivity(context, design, { tool: 'design_screenshot', artboard: /^[a-z0-9]{8}$/.test(input.artboard) ? input.artboard : null, oids: input.oid ? [input.oid] : [] }, async () => {
          const { image, artboard } = await this.exports.screenshot(context.files, design, input);
          return {
            result: {
              png: image.bytes,
              meta: {
                artboard: artboard.id,
                name: artboard.tree.name,
                ...(input.oid ? { oid: input.oid } : {}),
                width: image.width,
                height: image.height,
                note: 'Bound elements show as placeholders here. People see live values.',
              },
            },
          };
        });
      },
    };
  }
}
