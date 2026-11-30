import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { CommentsService } from '../../comments/services/comments.service.js';
import { DesignFilesService, httpError } from '../../design/services/design-files.service.js';
import type { DesignChecksDto } from '../dto/design-checks.dto.js';
import { designChecks } from '../lib/design-checks.js';

/**
 * The task page's "Before you approve" rows (contracts/design.md, "Design requests"): the design
 * read as the caller, its brand kit's warnings, the preset sizes, and its comment threads.
 */
@Injectable()
export class DesignChecksService {
  constructor(
    private readonly designs: DesignFilesService,
    private readonly comments: CommentsService,
  ) {}

  async checks(actor: Actor, workspaceId: string, nodeId: string): Promise<DesignChecksDto> {
    const { files, design } = await this.designs.designForActor(actor, workspaceId, nodeId);
    try {
      const listing = await files.list(design);
      const { manifest } = await files.readManifest(listing);
      const [artboards, kit, comments] = await Promise.all([
        files.readArtboards(listing, manifest),
        files.readKit(manifest),
        this.comments.counts(workspaceId, design.node.id),
      ]);
      const checked = designChecks(artboards, kit.kit);
      return {
        brand: { kit: { folder: kit.folder, found: !!kit.kit, problem: kit.kit ? null : kit.problem }, ...checked.brand },
        sizes: checked.sizes,
        comments,
      };
    } catch (error) {
      httpError(error);
    }
  }
}
