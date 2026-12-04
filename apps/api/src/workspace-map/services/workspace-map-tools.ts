import { Injectable } from '@nestjs/common';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { linksFrom, type WorkspaceLinksSource } from '../../common/lib/app-links.js';
import { AppError } from '../../common/lib/errors.js';
import { normalizePath, ToolError } from '../../mcp/lib/paths.js';
import type { RunReach } from '../../search/lib/scope.js';
import type { DescribeFolderToolInput, WorkspaceMapToolInput, WorkspaceMapToolset } from '../lib/mcp-tools.js';
import { renderMap } from '../lib/render.js';
import { type MapView, TOP } from '../lib/view.js';
import { RepoFoldersService } from './repo-folders.service.js';
import { MAX_ANSWER_FOLDERS, nothingAt, personIntro, WorkspaceMapService } from './workspace-map.service.js';

/** What the MCP server knows about the caller of one request. */
export interface WorkspaceMapToolContext {
  actor: Actor;
  workspaceId: string;
  /** What a run token's run reaches (src/mcp/lib/run-scope.ts); null for an API key. */
  reach: () => Promise<RunReach | null>;
  /** Each folder's page in the app (`url` in describe_folder), so an agent can link the folders it names. */
  links?: WorkspaceLinksSource;
}

/**
 * The `workspace_map` and `describe_folder` tools for one MCP request, as the run's person or the
 * key's owner. A task run reaches its task's team folder only (contracts/workspace-map.md, "MCP tools").
 */
@Injectable()
export class WorkspaceMapToolsFactory {
  constructor(
    private readonly maps: WorkspaceMapService,
    private readonly repos: RepoFoldersService,
  ) {}

  for(context: WorkspaceMapToolContext): WorkspaceMapToolset {
    return {
      map: (input) => this.map(context, input),
      describe: (input) => this.describe(context, input),
    };
  }

  /** The reader's view, narrowed to a task run's team folder; and who a missing path is "nothing … that" for. */
  private async view(context: WorkspaceMapToolContext): Promise<{ view: MapView; who: string }> {
    const reach = await context.reach();
    const only = reach?.kind === 'task' ? new Set([reach.rootId]) : null;
    const view = await this.maps.viewFor(context.workspaceId, context.actor.userId, only).catch((error: unknown) => {
      if (error instanceof AppError) throw new ToolError(error.message);
      throw error;
    });
    if (reach?.kind === 'task' && !view.roots().length) {
      throw new ToolError(`This run's person can no longer reach the ${reach.teamName} folder, so this run can't map it.`);
    }
    return { view, who: reach ? 'this run' : 'you' };
  }

  private async map(context: WorkspaceMapToolContext, input: WorkspaceMapToolInput): Promise<string> {
    const path = normalizePath(input.path);
    const [{ view, who }, workspaceName] = await Promise.all([this.view(context), this.maps.workspaceName(context.workspaceId)]);
    const folder = view.resolve(path);
    if (!folder) throw new ToolError(nothingAt(path, who));
    return renderMap(view, folder, { intro: [personIntro(workspaceName, displayName(context.actor), view.map.builtAt)], depth: input.depth });
  }

  private async describe(context: WorkspaceMapToolContext, input: DescribeFolderToolInput): Promise<unknown> {
    const path = normalizePath(input.path);
    const [{ view, who }, links] = await Promise.all([this.view(context), linksFrom(context.links)]);
    const folder = view.resolve(path);
    if (!folder) throw new ToolError(nothingAt(path, who));
    /** A folder's page in the app (a project's and a design's folder too); the top has none. */
    const urlAt = (at: string) => {
      const found = links ? view.resolve(at) : null;
      return links && found && found !== TOP ? { url: links.file(found) } : {};
    };
    const shown = view.toView(folder, 1, { folders: MAX_ANSWER_FOLDERS, truncated: false });
    // A repo folder: its open pull requests, as Reads keeps them (contracts/workspace-map.md, "Repository folders").
    if (shown.repo) shown.repo = { ...shown.repo, openPullRequests: await this.repos.openPullRequests(context.workspaceId, shown.path).catch(() => null) };
    return {
      ...shown,
      ...urlAt(shown.path),
      children: (shown.children ?? []).map(({ note: _note, keyFiles: _keyFiles, databases: _databases, children: _children, ...child }) => ({ ...child, ...urlAt(child.path) })),
      builtAt: view.map.builtAt,
    };
  }
}
