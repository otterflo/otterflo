import { Body, Controller, HttpCode, Logger, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import { StorageAccessService, storageTokenLabels } from '../services/storage-access.service.js';
import { StorageTokenHooks } from '../services/storage-token-hooks.js';
import { StorageTokenDto, StorageTokenRequestDto } from '../dto/tokens.dto.js';
import { AllowedWhileSuspended } from '../../workspaces/decorators/allowed-while-suspended.decorator.js';

@ApiTags('Storage access')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/storage-token')
export class StorageTokenController {
  private readonly logger = new Logger(StorageTokenController.name);

  constructor(
    private readonly storageAccess: StorageAccessService,
    private readonly myFiles: MyFilesService,
    private readonly hooks: StorageTokenHooks,
  ) {}

  @Post()
  @AllowedWhileSuspended()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mint a storage access token',
    description:
      'A 10-minute token for the storage service. Owners and admins get every team folder; ' +
      'members get General and their teams. A signed-in session\'s token also names the person\'s own My files (made the first time; ' +
      '`myFilesRootId`), which no one else\'s token ever reaches. The desktop app (a desktop sign-in session) may label the token with ' +
      '`agent` and `device`, which the storage service records on the changes made with it; anyone else sending them gets 400.',
  })
  @ApiBody({ type: StorageTokenRequestDto, required: false })
  @ApiOkResponse({ type: StorageTokenDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Labels from a session that is not a desktop sign-in, or labels that do not fit.' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async mint(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: StorageTokenRequestDto): Promise<StorageTokenDto> {
    const { agent, device } = storageTokenLabels(actor, body);
    // A signed-in person's own files (contracts/product-api.md, "My files and From chats"); never an
    // API key's, a run's or a connected agent's.
    const session = !actor.apiKey && !actor.run && !actor.connection;
    const mine = session ? await this.ensureMyFiles(actor, id) : null;
    const { token, expiresAt, storageUrl } = await this.storageAccess.issue(actor, id, agent, { device, ...(session ? { myFiles: 'write' as const } : {}) });
    // Their own My files' designs from before lose their .design ending, as them, after this answer (contracts/design.md, "The one-time rename").
    if (mine?.rootId) this.hooks.sessionToken(actor, mine.workspaceId);
    return { token, expiresAt, storageUrl, ...(session ? { myFilesRootId: mine?.rootId ?? null } : {}) };
  }

  /** The person's My files, made the first time. Sync never waits on it: a failure leaves it out this time. */
  private async ensureMyFiles(actor: Actor, id: string): Promise<{ workspaceId: string; rootId: string | null }> {
    const { workspace } = await this.storageAccess.membershipOf(actor, id);
    try {
      return { workspaceId: workspace.id, rootId: await this.myFiles.ensure(workspace.id, { userId: actor.userId, name: displayName(actor) }) };
    } catch (error) {
      this.logger.warn(`Could not make the My files of ${actor.userId} in ${workspace.id}: ${String(error)}`);
      return { workspaceId: workspace.id, rootId: null };
    }
  }
}
