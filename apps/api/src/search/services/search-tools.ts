import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { linksFrom, type WorkspaceLinks, type WorkspaceLinksSource } from '../../common/lib/app-links.js';
import { normalizePath, ToolError } from '../../mcp/lib/paths.js';
import { folderKey } from '../../sharing/lib/hidden-parts.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import type { GrepToolInput, SearchToolInput, SearchToolset } from '../lib/mcp-tools.js';
import { parseQuery } from '../lib/query.js';
import { readerScope, type RunReach, ScopeError } from '../lib/scope.js';
import { snippetText } from '../lib/snippet.js';
import { SearchGrepService } from './search-grep.service.js';
import { cursorFrom, type SearchHit, SearchQueryService } from './search-query.service.js';

/** What the MCP server knows about the caller of one request. */
export interface SearchToolContext {
  actor: Actor;
  workspaceId: string;
  /** What a run token's run reaches (src/mcp/lib/run-scope.ts); null for an API key. */
  reach: () => Promise<RunReach | null>;
  /** A storage token as the person and agent: a task run's reaches its team's folder only. */
  storageToken: () => Promise<string>;
  /** Each result's page in the app (`url`), so an agent can link what it found. */
  links?: WorkspaceLinksSource;
}

/** A result's page in the app: its task's, its chat's, or its file's. Null without links or an id. */
export function resultUrl(hit: Pick<SearchHit, 'kind' | 'title' | 'path' | 'nodeId' | 'taskId' | 'chatId'>, links: WorkspaceLinks | null): string | null {
  if (!links) return null;
  if (hit.kind === 'chat') return hit.chatId ? links.chat({ id: hit.chatId, title: hit.title }) : null;
  if (hit.kind === 'task' && hit.taskId) return links.task({ id: hit.taskId, title: hit.title });
  if (!hit.nodeId) return null;
  // A file's address is made from its name: the last part of its path.
  const name = hit.path?.split('/').filter(Boolean).pop() ?? hit.title ?? '';
  return links.file({ id: hit.nodeId, name });
}

/** A result for agents: plain-text snippet, the team by name, its page in the app, and no empty fields. */
export function forAgent(hit: SearchHit, links: WorkspaceLinks | null = null): Record<string, unknown> {
  const shown: Record<string, unknown> = {
    kind: hit.kind,
    title: hit.title,
    path: hit.path,
    taskId: hit.taskId,
    chatId: hit.chatId,
    messageId: hit.messageId,
    team: hit.teamName,
    status: hit.status,
    matchedIn: hit.matchedIn,
    snippet: snippetText(hit.snippet),
    updatedAt: hit.updatedAt,
    url: resultUrl(hit, links),
  };
  return Object.fromEntries(Object.entries(shown).filter(([, value]) => value !== null && value !== ''));
}

/** Storage failures as messages an agent can act on. */
function explain(error: unknown, path: string): never {
  if (error instanceof ToolError) throw error;
  if (error instanceof StorageError) {
    if (error.unavailable) throw new ToolError('The storage service is unavailable. Try again in a moment.');
    if (error.status === 401) throw new ToolError('Storage access was refused. Try again.');
    if (error.status === 403) throw new ToolError(`You can't read the files in ${path}.`);
    if (error.status === 404) throw new ToolError(`Nothing at ${path}. Use list_files with path "/" to see the team folders.`);
    throw new ToolError(error.message);
  }
  throw error;
}

/**
 * The `search` and `grep_files` tools for one MCP request, as the run's person or the key's
 * owner, with what a run reaches applied on top (contracts/search.md, "MCP tools").
 */
@Injectable()
export class SearchToolsFactory {
  constructor(
    private readonly shareRoots: ShareRootsService,
    private readonly queries: SearchQueryService,
    private readonly storage: StoragePublicClient,
    private readonly grepService: SearchGrepService,
  ) {}

  for(context: SearchToolContext): SearchToolset {
    return {
      search: (input) => this.search(context, input),
      grep: (input) => this.grep(context, input),
    };
  }

  private async search(context: SearchToolContext, input: SearchToolInput): Promise<unknown> {
    const query = parseQuery(input.query);
    if (!query) throw new ToolError('Search for at least one word: letters or digits.');
    const cursor = cursorFrom(input.cursor);
    if (input.cursor && !cursor) throw new ToolError('cursor is not one this tool gave. Search again without it.');
    const { workspaceId, actor } = context;
    const [teams, access, reach] = await Promise.all([
      this.shareRoots.teams(workspaceId),
      this.shareRoots.accessOf(workspaceId, actor.userId),
      context.reach(),
    ]);
    let team: { rootId: string; name: string } | null = null;
    if (input.team !== undefined) {
      const wanted = input.team.trim().replace(/^\/+|\/+$/g, '');
      const found = teams.find(
        (candidate) => candidate.id === wanted || folderKey(candidate.name) === folderKey(wanted) || candidate.key.toLowerCase() === wanted.toLowerCase(),
      );
      if (!found) throw new ToolError(`No team "${input.team}" in this workspace. Use a team's name or key, such as ${teams[0]?.name ?? 'General'}.`);
      team = { rootId: found.rootId, name: found.name };
    }
    let scope;
    try {
      scope = readerScope({ userId: actor.userId, access, kinds: input.kind, team, run: reach });
    } catch (error) {
      if (error instanceof ScopeError) throw new ToolError(error.message);
      throw error;
    }
    const [page, links] = await Promise.all([this.queries.search(workspaceId, scope, query, { limit: input.limit, cursor }), linksFrom(context.links)]);
    return { results: page.results.map((hit) => forAgent(hit, links)), nextCursor: page.nextCursor };
  }

  private async grep(context: SearchToolContext, input: GrepToolInput): Promise<unknown> {
    const path = normalizePath(input.path);
    const token = await context.storageToken();
    const session = this.storage.withToken(token);
    let under = null;
    if (path !== '/') {
      under = await session.resolve(path).catch((error: unknown) => explain(error, path));
      if (!under) throw new ToolError(`Nothing at ${path}. Use list_files with path "/" to see the team folders.`);
    }
    // Narrowed by the search index where it can be, with the same matches (contracts/search.md).
    const { result, index } = await this.grepService
      .grep({
        workspaceId: context.workspaceId,
        token,
        under,
        pattern: input.pattern,
        ignoreCase: input.ignoreCase ?? false,
        maxMatches: input.maxMatches ?? 50,
      })
      .catch((error: unknown) => explain(error, path));
    return {
      matches: result.matches.map(({ path: file, line, column, text }) => ({ path: file, line, column, text })),
      filesSearched: result.filesSearched,
      filesSkipped: result.filesSkipped,
      truncated: result.truncated,
      stoppedBy: result.stoppedBy,
      index,
    };
  }
}
