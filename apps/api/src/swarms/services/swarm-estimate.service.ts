import { Injectable } from '@nestjs/common';
import { SandboxTimeService } from '../../sandbox-time/services/sandbox-time.service.js';
import { monthOf } from '../../spend/lib/budget-math.js';
import { buildEstimate, type EstimatedHelper } from '../lib/estimate.js';
import type { HelpersEstimate } from '../lib/swarm-types.js';

export type { EstimatedHelper } from '../lib/estimate.js';

/**
 * The estimate every `start_helpers` answer and card carries (contracts/agent-swarms.md, "Where
 * helpers run"), computed by the API from the slices and the places, with the workspace's included
 * sandbox minutes left this month where sandbox time is counted. Its words: lib/estimate.ts.
 */
@Injectable()
export class SwarmEstimateService {
  constructor(private readonly sandboxTime: SandboxTimeService) {}

  async estimate(workspaceId: string, helpers: readonly EstimatedHelper[]): Promise<HelpersEstimate> {
    return buildEstimate(helpers, await this.includedMinutesLeft(workspaceId));
  }

  /** The included sandbox minutes left this month, or null where sandbox time isn't counted or billing hasn't said. */
  private async includedMinutesLeft(workspaceId: string): Promise<number | null> {
    if (!this.sandboxTime.on) return null;
    const month = await this.sandboxTime.month(workspaceId, monthOf(new Date()));
    if (month.includedSeconds === null) return null;
    return Math.max(0, Math.floor((month.includedSeconds - month.usedSeconds) / 60));
  }
}
