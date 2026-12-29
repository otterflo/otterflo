import { Injectable } from '@nestjs/common';
import { AboutKindsService } from '../../chats/services/about-kinds.service.js';
import { nameInQuotes } from '../../common/lib/quoted-text.js';
import { InstructionsService } from './instructions.service.js';

/** The id of the whole of it; a part of it has its team's. */
const WORKSPACE = 'workspace';
const WHOLE = 'the Guide, what every agent here reads before it starts (get_instructions gives its text)';
const partOf = (team: string) => `the part of the Guide for the team folder ${nameInQuotes(team)}, what agents read when they work there (get_instructions gives its text)`;

/**
 * Messages about the Guide (contracts/product-api.md, "What a message is about"): the whole of it, for
 * every member, and one team folder's part, by the team's id, for who can open that folder.
 */
@Injectable()
export class GuideAboutsService {
  constructor(kinds: AboutKindsService, instructions: InstructionsService) {
    kinds.set('guide', {
      resolve: async (id, { actor, workspaceId }) => {
        if (id === WORKSPACE) return { id, name: 'Guide', said: WHOLE };
        const { role, all, mine } = await instructions.teams(workspaceId, actor.userId);
        const team = (role === 'owner' || role === 'admin' ? all : mine).find((each) => each.id === id);
        return team ? { id, name: `Guide for ${team.name}`, uses: { roots: [team.rootId] }, said: partOf(team.name) } : null;
      },
      visible: async (items, { workspaceId, userId, roots }) => {
        const there = new Set((await instructions.teams(workspaceId, userId)).all.map(({ id }) => id));
        return items.map(({ about }) => about.id === WORKSPACE || (there.has(about.id) && about.uses.roots.every((root) => roots.canOpen(root))));
      },
      tell: async (items, { workspaceId, userId }) => {
        const teams = new Map((await instructions.teams(workspaceId, userId)).all.map((team) => [team.id, team]));
        return items.map(({ id }) => {
          if (id === WORKSPACE) return { thing: WHOLE };
          const team = teams.get(id);
          return team ? { thing: partOf(team.name), roots: [team.rootId] } : null;
        });
      },
    });
  }
}
