import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { SearchQueryDto, SearchResponseDto } from '../dto/search.dto.js';
import { parseQuery } from '../lib/query.js';
import { readerScope, type ResultKind, ScopeError } from '../lib/scope.js';
import { SearchBackfillService } from './search-backfill.service.js';
import { cursorFrom, type SearchHit, SearchQueryService } from './search-query.service.js';

/** A result as REST sends it: `teamName` is for agents. */
const toDto = ({ teamName: _teamName, ...hit }: SearchHit) => hit;

/** `GET /v1/workspaces/:id/search` and the reindex (contracts/search.md, "REST"). */
@Injectable()
export class SearchService {
  constructor(
    private readonly access: WorkspaceAccessService,
    private readonly shareRoots: ShareRootsService,
    private readonly queries: SearchQueryService,
    private readonly backfill: SearchBackfillService,
  ) {}

  async search(actor: Actor, workspaceId: string, input: SearchQueryDto): Promise<SearchResponseDto> {
    await this.access.membership(actor, workspaceId);
    const query = parseQuery(input.q);
    if (!query) throw invalid('Search for at least one word: letters or digits.');
    const cursor = cursorFrom(input.cursor);
    if (input.cursor && !cursor) throw invalid('cursor is not one this search gave. Start again without it.');
    let team: { rootId: string; name: string } | null = null;
    if (input.team) {
      const found = (await this.shareRoots.teams(workspaceId)).find((candidate) => candidate.id === input.team);
      if (!found) throw notFound('Team not found.');
      team = { rootId: found.rootId, name: found.name };
    }
    let scope;
    try {
      scope = readerScope({
        userId: actor.userId,
        access: await this.shareRoots.accessOf(workspaceId, actor.userId),
        kinds: input.kind ? (input.kind.split(',') as ResultKind[]) : undefined,
        team,
      });
    } catch (error) {
      if (error instanceof ScopeError) throw forbidden(error.message);
      throw error;
    }
    const page = await this.queries.search(workspaceId, scope, query, { limit: input.limit, cursor });
    return { results: page.results.map(toDto), nextCursor: page.nextCursor };
  }

  /** Rebuilds a workspace's index in the background (owners and admins). */
  async reindex(actor: Actor, workspaceId: string): Promise<void> {
    await this.access.requireAdmin(actor, workspaceId, 'rebuild the search index');
    await this.backfill.reindex(workspaceId);
  }
}
