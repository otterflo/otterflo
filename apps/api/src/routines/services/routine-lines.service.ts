import { Injectable } from '@nestjs/common';
import { ActionItemsService } from '../../sharing/services/action-items.service.js';
import { RoutinesService } from './routines.service.js';

/**
 * The line a chat shows when an agent made or changed a routine (`action.done`, contracts/agent-runs.md,
 * "Events"): stored without its name, which a reader gets when they may see the routine (RoutinesService).
 */
@Injectable()
export class RoutineLinesService {
  constructor(items: ActionItemsService, routines: RoutinesService) {
    items.set('routine', async (ids, { workspaceId, userId }) => {
      const seen = await routines.seen(workspaceId, userId, ids);
      return new Map([...seen].map(([id, routine]) => [id, routine.name]));
    });
  }
}
