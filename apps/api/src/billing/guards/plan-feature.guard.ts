import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { RequestWithActor } from '../../auth/lib/actor.js';
import { unauthorized } from '../../common/lib/errors.js';
import type { Feature } from '../lib/billing-wire.js';
import { WorkspacePlansService } from '../services/workspace-plans.service.js';

/** `@RequireFeature()`'s check: the route's workspace (`:id`) must have the feature where its plan gates it. */
@Injectable()
export class PlanFeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly plans: WorkspacePlansService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = this.reflector.getAllAndOverride<Feature | undefined>('otterflo:required-feature', [context.getHandler(), context.getClass()]);
    if (!feature) return true;
    const req = context.switchToHttp().getRequest<RequestWithActor & { params: Record<string, string> }>();
    if (!req.actor) throw unauthorized();
    await this.plans.requireFeature(req.actor, req.params.id ?? '', feature);
    return true;
  }
}
