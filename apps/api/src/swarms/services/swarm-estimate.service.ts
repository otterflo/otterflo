import { Injectable } from '@nestjs/common';
import { notBuilt } from '../lib/helper-errors.js';
import type { HelperPlace, HelpersEstimate, HelperSlice } from '../lib/swarm-types.js';

/** One helper the estimate counts: its slice and where it would run. */
export interface EstimatedHelper {
  slice: HelperSlice;
  place: HelperPlace;
}

/**
 * The estimate every `start_helpers` answer and card carries (contracts/agent-swarms.md, "Where
 * helpers run"), computed by the API from the slices and the places, with its words.
 */
@Injectable()
export class SwarmEstimateService {
  async estimate(_workspaceId: string, _helpers: readonly EstimatedHelper[]): Promise<HelpersEstimate> {
    throw notBuilt('The estimate');
  }
}
