import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { WorkspacesService } from '../../workspaces/services/workspaces.service.js';
import type { MeDto } from '../dto/me.dto.js';
import { AccountSettingsService } from './account-settings.service.js';

@Injectable()
export class UsersService {
  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly cloud: CloudService,
    private readonly settings: AccountSettingsService,
  ) {}

  /** The signed-in person, their workspaces and the active one (`GET /v1/me`). */
  async me(actor: Actor): Promise<MeDto> {
    const [workspaces, view] = await Promise.all([this.workspaces.listForActor(actor), this.settings.viewOf(actor)]);
    const active = workspaces.some((w) => w.id === actor.activeWorkspaceId) ? actor.activeWorkspaceId : null;
    return {
      user: { id: actor.userId, name: actor.name, email: actor.email, image: actor.image },
      workspaces,
      activeWorkspaceId: active,
      // The people who run the deployment (contracts/product-api.md, "Me"): never an API key or a run.
      serverAdmin: !actor.apiKey && !actor.run && (await this.cloud.isServerAdmin(actor)),
      view,
    };
  }
}
