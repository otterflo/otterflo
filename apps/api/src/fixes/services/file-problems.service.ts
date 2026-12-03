import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { MAX_ARTBOARD_BYTES, parseArtboard, sanitizeArtboard } from '@otterflo/design';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { designChecks } from '../../design-review/lib/design-checks.js';
import { DesignError, type DesignFiles, type DesignRef } from '../../design/lib/design-files.js';
import { DesignFilesService, httpError } from '../../design/services/design-files.service.js';
import { decodeText, normalizePath, ToolError } from '../../mcp/lib/paths.js';
import { allows } from '../../runs/lib/run-storage.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { parseProjectFile } from '../../tasks/lib/project-file.js';
import { checkTaskText } from '../../tasks/lib/task-check.js';
import { MAX_TASK_FILE_BYTES, tooLargeMessage } from '../../tasks/lib/task-paths.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { artboardProblem, designFolderOf, fixKindOf, manifestProblem } from '../lib/file-problems.js';
import type { FileProblem } from '../lib/fix-instruction.js';

/** How many earlier versions are read to find the last one that read cleanly, when no index keeps it. */
const LAST_GOOD_SCAN = 5;
/** The most of design.json that is read: past this the file can't be fixed by an agent. */
const MANIFEST_READ_BYTES = 1024 * 1024;

const cleanly = (path: string) => invalid(`${path} reads cleanly: there is nothing for Otterflo to fix.`);

/** A storage or design failure as the API answers it. */
function answer(error: unknown, path: string): never {
  if (error instanceof AppError) throw error;
  if (error instanceof DesignError) httpError(error);
  if (error instanceof FileTooLargeError) throw invalid(`${path} is too large for Otterflo to fix.`);
  if (error instanceof StorageError) {
    if (error.unavailable) throw storageUnavailable();
    if (error.status === 403 || error.status === 404) throw notFound(`There is no file at ${path} that you can open.`);
  }
  throw error;
}

/**
 * What makes a file read as broken (contracts/agent-runs.md, "Fix with agent"), read as the person
 * who asks: a task file's or `project.md`'s `error`, a `design.json` that won't read, an artboard
 * whose checks fail or whose HTML the cleanup had to strip. With the newest earlier version that
 * read cleanly, when there is one.
 */
@Injectable()
export class FileProblemsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly designs: DesignFilesService,
  ) {}

  /**
   * The problem of the file at `path`. 404 when the person can't open it, 403 when they can't write
   * it, 400 when it reads cleanly or isn't a kind of file Otterflo fixes.
   */
  async find(actor: Actor, workspaceId: string, rawPath: string): Promise<FileProblem> {
    let path: string;
    try {
      path = normalizePath(rawPath);
    } catch (error) {
      throw invalid(error instanceof ToolError ? error.message : 'path must be a workspace path, such as /Marketing/tasks/MKT-12.md.');
    }
    if (path === '/') throw invalid('path must be a file, such as /Marketing/tasks/MKT-12.md.');
    const { token, roots } = await this.storageAccess.issue(actor, workspaceId);
    const session = this.storage.withToken(token);
    try {
      const node = await session.resolve(path);
      if (!node) throw notFound(`There is no file at ${path} that you can open.`);
      if (node.kind !== 'file') throw invalid(`${node.path} is a folder. Fix with agent repairs one file.`);
      if (!allows(roots, node.rootId, 'write')) throw forbidden(`You can read ${node.path}, not change it, so Otterflo can't fix it for you.`);
      const kind = fixKindOf(node.path);
      switch (kind) {
        case 'task':
          return await this.task(session, workspaceId, node);
        case 'project':
          return await this.project(session, node);
        case 'design':
          return await this.manifest(session, await this.designs.forActor(actor, workspaceId), node);
        case 'artboard':
          return await this.artboard(session, await this.designs.forActor(actor, workspaceId), node);
        default:
          throw invalid(`Otterflo reads ${node.name} as it is. Fix with agent repairs task files, project.md, design.json and artboards.`);
      }
    } catch (error) {
      answer(error, path);
    }
  }

  private async task(session: StorageSession, workspaceId: string, node: StorageNode): Promise<FileProblem> {
    const read = await this.text(session, node, MAX_TASK_FILE_BYTES);
    const problem = checkTaskText(node.path, read.text).error;
    if (!problem) throw cleanly(node.path);
    // The index keeps the last version that read cleanly (contracts/tasks-api.md, "Never hidden: the last good read").
    const rows: Array<{ last_good_version: number | null }> = await this.dataSource.query(
      `SELECT "last_good_version" FROM "task_index" WHERE "workspace_id" = $1 AND "node_id" = $2`,
      [workspaceId, node.id],
    );
    const good = rows[0]?.last_good_version ?? null;
    const lastGood =
      good !== null && good < read.version
        ? await this.text(session, node, MAX_TASK_FILE_BYTES, good).then(
            ({ text }) => ({ version: good, text }),
            () => null,
          )
        : null;
    return this.problem('task', node, read.version, problem, lastGood);
  }

  private async project(session: StorageSession, node: StorageNode): Promise<FileProblem> {
    const read = await this.text(session, node, MAX_TASK_FILE_BYTES);
    const check = (text: string) => parseProjectFile(text).error;
    const problem = check(read.text);
    if (!problem) throw cleanly(node.path);
    return this.problem('project', node, read.version, problem, await this.lastClean(session, node, read.version, MAX_TASK_FILE_BYTES, check));
  }

  private async manifest(session: StorageSession, files: DesignFiles, node: StorageNode): Promise<FileProblem> {
    await this.designOf(files, designFolderOf(node.path, 'design'), node);
    const read = await this.text(session, node, MANIFEST_READ_BYTES);
    const problem = manifestProblem(read.text, read.size);
    if (!problem) throw cleanly(node.path);
    const lastGood = await this.lastClean(session, node, read.version, MANIFEST_READ_BYTES, (text) => manifestProblem(text));
    return this.problem('design', node, read.version, problem, lastGood);
  }

  private async artboard(session: StorageSession, files: DesignFiles, node: StorageNode): Promise<FileProblem> {
    const design = await this.designOf(files, designFolderOf(node.path, 'artboard'), node);
    const listing = await files.list(design);
    const id = [...listing.artboards].find(([, file]) => file.id === node.id)?.[0];
    if (!id) throw invalid(`${node.name} isn't an artboard Otterflo reads in ${design.name}.`);
    const [loaded, { manifest }] = await Promise.all([files.readArtboard(id, node), files.readManifest(listing)]);
    const { kit } = await files.readKit(manifest);
    const check = (tree: typeof loaded.tree, removed: typeof loaded.removed) => {
      const checked = designChecks([{ id, tree }], kit);
      return artboardProblem({ name: tree.name, removed, warnings: checked.brand.byArtboard[0]?.warnings ?? [], size: checked.sizes.mismatches[0] ?? null });
    };
    const problem = check(loaded.tree, loaded.removed);
    if (!problem) throw cleanly(node.path);
    const lastGood = await this.lastClean(session, node, loaded.version, MAX_ARTBOARD_BYTES, (text) => {
      const { html, removed } = sanitizeArtboard(text, { id });
      return check(parseArtboard(html, { id }), removed);
    });
    return this.problem('artboard', node, loaded.version, problem, lastGood);
  }

  /** The design a file is in: 400 when its folder isn't one. */
  private async designOf(files: DesignFiles, folder: string, node: StorageNode): Promise<DesignRef> {
    try {
      return await files.resolve(folder);
    } catch (error) {
      if (error instanceof DesignError && (error.status === 400 || error.status === 404)) {
        throw invalid(`${node.path} isn't in a design, so Otterflo reads it as it is.`);
      }
      throw error;
    }
  }

  /** A file's text at a version (the newest when none is given): 400 when it isn't text or is too large. */
  private async text(session: StorageSession, node: StorageNode, maxBytes: number, version?: number): Promise<{ text: string; version: number; size: number }> {
    let content;
    try {
      content = await session.readContent(node.id, version, { maxBytes });
    } catch (error) {
      if (error instanceof FileTooLargeError) {
        throw invalid(maxBytes === MAX_TASK_FILE_BYTES ? tooLargeMessage(node.path) : `${node.path} is too large for Otterflo to fix.`);
      }
      throw error;
    }
    const text = decodeText(content.bytes);
    if (text === null) throw invalid(`${node.path} is not a text file, so Otterflo can't fix it.`);
    return { text, version: content.version ?? version ?? node.version ?? 1, size: content.bytes.length };
  }

  /** The newest of a few earlier versions that reads cleanly by `check`, or null. */
  private async lastClean(
    session: StorageSession,
    node: StorageNode,
    before: number,
    maxBytes: number,
    check: (text: string) => string | null,
  ): Promise<{ version: number; text: string } | null> {
    const versions = await session.versions(node.id).catch(() => []);
    const earlier = versions
      .filter((version) => version.version < before && version.size <= maxBytes)
      .sort((a, b) => b.version - a.version)
      .slice(0, LAST_GOOD_SCAN);
    for (const { version } of earlier) {
      const read = await this.text(session, node, maxBytes, version).catch(() => null);
      if (read && check(read.text) === null) return { version, text: read.text };
    }
    return null;
  }

  private problem(kind: FileProblem['kind'], node: StorageNode, version: number, problem: string, lastGood: FileProblem['lastGood']): FileProblem {
    return { kind, path: node.path, nodeId: node.id, rootId: node.rootId, version, problem, lastGood };
  }
}
