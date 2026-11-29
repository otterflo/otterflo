import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { RoutineFoldersService } from '../services/routine-folders.service.js';
import { RoutinePluginsService } from '../services/routine-plugins.service.js';

/**
 * Development only (`OTTERFLO_CLOUD=fake`; refused in production with the fake): an item arrives at
 * a plugin account of the fake connect service (an email, a message), which queues its thin
 * `provider.event`, so routines' plugin triggers can be tried on the dev stack (docs/development.md,
 * "Otterflo Cloud and plugins in development"). The events reader delivers it like any other.
 */
@ApiExcludeController()
@Controller('v1/routines/fake/plugin-events')
export class FakePluginEventsController {
  constructor(
    private readonly plugins: RoutinePluginsService,
    private readonly folders: RoutineFoldersService,
  ) {}

  @Post()
  @HttpCode(202)
  async arrive(@CurrentActor() actor: Actor, @Body() body: { accountId?: unknown; type?: unknown; kind?: unknown; item?: unknown }): Promise<{ id: string }> {
    const fake = this.plugins.connect.fake;
    if (!fake) throw notFound('Not found.');
    if (!isUuid(body.accountId) || typeof body.type !== 'string' || !body.item || typeof body.item !== 'object') throw invalid('Send accountId, type and item.');
    const account = await this.plugins.accounts.row(body.accountId);
    if (!account || !(await this.folders.reach(account.workspace_id, actor.userId)).role) throw notFound('Account not found.');
    const item = body.item as Record<string, unknown>;
    const id = typeof item.id === 'string' && item.id ? item.id.slice(0, 200) : `msg_${Date.now().toString(36)}`;
    fake.addItem(account.id, { ...item, id }, { type: body.type.slice(0, 100), kind: typeof body.kind === 'string' ? body.kind.slice(0, 40) : 'message' });
    return { id };
  }
}
