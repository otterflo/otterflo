import { Injectable } from '@nestjs/common';
import { AboutKindsService } from '../../chats/services/about-kinds.service.js';
import { nameInQuotes } from '../../common/lib/quoted-text.js';
import { RoutineFoldersService } from './routine-folders.service.js';
import { RoutinesService } from './routines.service.js';

/**
 * Messages about a routine (contracts/product-api.md, "What a message is about"): for who sees it
 * (RoutinesService), in the team folder it was in when the message was sent and in the one it is in now.
 */
@Injectable()
export class RoutineAboutsService {
  constructor(kinds: AboutKindsService, routines: RoutinesService, folders: RoutineFoldersService) {
    kinds.set('routine', {
      resolve: async (id, { actor, workspaceId }) => {
        const { routine } = await routines.view(actor, id);
        if (routine.workspaceId !== workspaceId) return null;
        const rootId = (await folders.teams(workspaceId)).get(routine.teamId)?.rootId;
        if (!rootId) return null;
        return { id: routine.id, name: routine.name, uses: { roots: [rootId] }, said: `the routine ${nameInQuotes(routine.name)} (id ${routine.id})` };
      },
      visible: async (items, reader) => {
        const seen = await routines.seen(reader.workspaceId, reader.userId, items.map(({ about }) => about.id));
        return items.map(({ about }) => seen.has(about.id) && about.uses.roots.every((root) => reader.roots.canOpen(root)));
      },
      tell: async (items, { workspaceId, userId }) => {
        const [seen, teams] = await Promise.all([routines.seen(workspaceId, userId, items.map(({ id }) => id)), folders.teams(workspaceId)]);
        return items.map(({ id, said }) => {
          const rootId = teams.get(seen.get(id)?.teamId ?? '')?.rootId;
          return said && rootId ? { thing: said, roots: [rootId] } : null;
        });
      },
    });
  }
}
