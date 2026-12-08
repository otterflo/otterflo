import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { DesignError, DesignFiles } from '../../design/lib/design-files.js';
import { DesignIndexService } from '../../design/services/design-index.service.js';
import { decodeText, mediaTypeFor } from '../../mcp/lib/paths.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { parseProjectFile, PROJECT_FILE_NAME, updateProjectFile } from '../../tasks/lib/project-file.js';
import { parseTaskFile, updateTaskFile } from '../../tasks/lib/task-file.js';
import { isTaskPath, MAX_TASK_FILE_BYTES } from '../../tasks/lib/task-paths.js';
import { fileRefOf, TaskIndexService } from '../../tasks/services/task-index.service.js';
import { storageProblem } from '../../tasks/services/task-storage.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import type { ItemGrant, RootGrants } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { IconUploadDto, ItemIconDto, SetIconResultDto } from '../dto/item-icons.dto.js';
import { saveIconRow } from '../lib/icon-rows.js';
import { iconToSave, mayChangeIcon, requirePerson } from '../lib/icon-rules.js';
import { imageTypeOf, MAX_UPLOAD_BYTES, MAX_UPLOADS } from '../lib/uploads.js';

/** Saves retried when someone else saves the same file at that moment. */
const SAVE_ATTEMPTS = 3;
/** Uploads the picker lists. */
const LISTED_UPLOADS = 48;

interface Session {
  files: StorageSession;
  roots: RootGrants;
  items: ItemGrant[];
}

/**
 * Icons for anything (contracts/icons-and-design-links.md, "Item icons"): an item's icon saved in
 * its own file when it has one (a task file, project.md, design.json), on the team for a
 * teamspace, and in item_icons by node id otherwise; and the workspace's uploaded icon images,
 * kept in the database and never as files. People set icons; agents only read them.
 */
@Injectable()
export class ItemIconsService {
  private readonly apiUrl: string;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly teams: TeamsService,
    private readonly index: TaskIndexService,
    private readonly designs: DesignIndexService,
    @InjectEnv() env: Env,
  ) {
    this.apiUrl = env.API_PUBLIC_URL.replace(/\/+$/, '');
  }

  private query = (sql: string, params: unknown[]) => this.dataSource.query(sql, params);

  /** Every icon set in the workspace on a node the caller may see, without names or paths. */
  async list(actor: Actor, workspaceId: string): Promise<{ icons: ItemIconDto[] }> {
    const { roots } = await this.storageAccess.issue(actor, workspaceId, undefined, { myFiles: 'read' });
    const explicit = Object.keys(roots).filter((root) => isUuid(root));
    const every = '*' in roots;
    // `*` reaches every team folder, never a private root.
    const visible = `(r.root_id = ANY($2::uuid[]) OR ($3::boolean AND r.root_id IN (SELECT root_id FROM teams WHERE workspace_id = $1)))`;
    const rows: Array<{ node_id: string; icon: string }> = await this.dataSource.query(
      `SELECT r.node_id, r.icon FROM item_icons r WHERE r.workspace_id = $1 AND ${visible}
       UNION ALL
       SELECT r.node_id, r.icon FROM task_index r WHERE r.workspace_id = $1 AND r.icon IS NOT NULL AND ${visible}
       UNION ALL
       SELECT r.folder_node_id, r.icon FROM project_index r WHERE r.workspace_id = $1 AND r.icon IS NOT NULL AND r.folder_node_id IS NOT NULL AND ${visible}
       UNION ALL
       SELECT t.root_id, t.custom_icon FROM teams t
       WHERE t.workspace_id = $1 AND t.custom_icon IS NOT NULL AND (t.root_id = ANY($2::uuid[]) OR $3::boolean)`,
      [workspaceId, explicit, every],
    );
    return { icons: rows.map((row) => ({ nodeId: row.node_id, icon: row.icon })) };
  }

  /** Sets or clears a node's icon where it belongs. */
  async set(actor: Actor, workspaceId: string, nodeId: string, value: string | null): Promise<SetIconResultDto> {
    requirePerson(actor);
    if (!isUuid(nodeId)) throw notFound('Nothing here has that id.');
    const session = await this.session(actor, workspaceId);
    const node = await session.files.node(nodeId).catch((error: unknown) => {
      throw storageProblem(error, 'That item');
    });
    if (!node) throw notFound('Nothing here has that id.');
    const icon = await iconToSave(this.query, workspaceId, value);

    // A teamspace: its team folder's root node.
    if (node.parentId === null) {
      const team = await this.teams.byRoot(workspaceId, node.id);
      if (!team) throw forbidden("This folder's icon can't be changed.");
      const saved = await this.teams.setCustomIcon(actor, workspaceId, team.id, icon);
      return { nodeId: node.id, icon: saved.customIcon, savedIn: 'team' };
    }
    if (!(await this.canWrite(session, node))) throw forbidden("You can't change this item.");

    if (node.kind === 'file' && isTaskPath(node.path)) {
      await this.saveTaskIcon(session.files, workspaceId, node, icon);
      return { nodeId: node.id, icon, savedIn: 'task' };
    }
    const children = node.kind === 'folder' ? (await session.files.list({ under: node.id, depth: 1 })).nodes : [];
    const projectFile =
      node.kind === 'file' && node.name.toLowerCase() === PROJECT_FILE_NAME
        ? node
        : children.find((child) => child.kind === 'file' && child.name.toLowerCase() === PROJECT_FILE_NAME);
    if (projectFile && !isTaskPath(projectFile.path)) {
      await this.saveProjectIcon(session.files, workspaceId, projectFile, icon);
      return { nodeId: node.id, icon, savedIn: 'project' };
    }
    const designRef = node.kind === 'folder' ? node.id : node.name.toLowerCase() === 'design.json' && node.parentId ? node.parentId : null;
    if (designRef && (await this.saveDesignIcon(session.files, workspaceId, designRef, icon))) {
      return { nodeId: node.id, icon, savedIn: 'design' };
    }
    await saveIconRow(this.query, workspaceId, { id: node.id, rootId: node.rootId, path: node.path }, icon, 'table', actor.userId);
    return { nodeId: node.id, icon, savedIn: 'table' };
  }

  // --- uploads ----------------------------------------------------------------------------------

  /** Keeps an uploaded icon image (PNG, JPEG or GIF, at most 5 MB), never as a file. */
  async upload(actor: Actor, workspaceId: string, mediaType: string, data: string): Promise<IconUploadDto> {
    requirePerson(actor);
    await this.access.membership(actor, workspaceId);
    if (Math.floor((data.length * 3) / 4) > MAX_UPLOAD_BYTES + 3) throw tooLarge();
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > MAX_UPLOAD_BYTES) throw tooLarge();
    const type = imageTypeOf(bytes);
    if (!type || type !== mediaType) throw invalid('Upload a PNG, JPG or GIF image.');
    const [{ count }]: Array<{ count: number }> = await this.dataSource.query(
      `SELECT count(*)::int AS count FROM item_icon_uploads WHERE workspace_id = $1`,
      [workspaceId],
    );
    if (count >= MAX_UPLOADS) throw invalid(`This workspace has ${MAX_UPLOADS} uploaded icons, the most it can keep.`);
    const [row]: Array<{ id: string; created_at: Date }> = await this.dataSource.query(
      `INSERT INTO item_icon_uploads (workspace_id, media_type, bytes, size, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`,
      [workspaceId, type, bytes, bytes.length, actor.userId],
    );
    return this.uploadDto(workspaceId, { id: row!.id, media_type: type, created_at: row!.created_at, created_by: actor.userId, name: actor.name });
  }

  async uploads(actor: Actor, workspaceId: string): Promise<{ uploads: IconUploadDto[] }> {
    await this.access.membership(actor, workspaceId);
    const rows: Array<{ id: string; media_type: string; created_at: Date; created_by: string | null; name: string | null }> = await this.dataSource.query(
      `SELECT u.id, u.media_type, u.created_at, u.created_by, p.name
       FROM item_icon_uploads u LEFT JOIN users p ON p.id = u.created_by
       WHERE u.workspace_id = $1 ORDER BY u.created_at DESC LIMIT ${LISTED_UPLOADS}`,
      [workspaceId],
    );
    return { uploads: rows.map((row) => this.uploadDto(workspaceId, row)) };
  }

  async image(actor: Actor, workspaceId: string, uploadId: string): Promise<{ bytes: Buffer; mediaType: string }> {
    await this.access.membership(actor, workspaceId);
    if (!isUuid(uploadId)) throw notFound('No such icon.');
    const rows: Array<{ bytes: Buffer; media_type: string }> = await this.dataSource.query(
      `SELECT bytes, media_type FROM item_icon_uploads WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, uploadId],
    );
    if (!rows[0]) throw notFound('No such icon.');
    return { bytes: rows[0].bytes, mediaType: rows[0].media_type };
  }

  private uploadDto(
    workspaceId: string,
    row: { id: string; media_type: string; created_at: Date; created_by: string | null; name: string | null },
  ): IconUploadDto {
    return {
      id: row.id,
      mediaType: row.media_type,
      url: `${this.apiUrl}/v1/workspaces/${workspaceId}/icons/uploads/${row.id}`,
      createdAt: new Date(row.created_at),
      createdBy: row.created_by ? { userId: row.created_by, name: row.name ?? '' } : null,
    };
  }

  // --- where an icon is saved -------------------------------------------------------------------

  private async session(actor: Actor, workspaceId: string): Promise<Session> {
    const { token, roots, items } = await this.storageAccess.issue(actor, workspaceId, undefined, { myFiles: 'write' });
    return { files: this.storage.withToken(token), roots, items: items ?? [] };
  }

  /** Write on the item's root, or an item shared with the person to edit that holds it (./lib/icon-rules.ts). */
  private async canWrite(session: Session, node: StorageNode): Promise<boolean> {
    const shared = session.items.filter((item) => item.root === node.rootId && item.node !== node.id);
    const itemPaths = new Map<string, string>();
    for (const item of shared) {
      const found = await session.files.node(item.node).catch(() => null);
      if (found) itemPaths.set(item.node, found.path);
    }
    return mayChangeIcon(session.roots, session.items, node, itemPaths);
  }

  /** Edits a front matter file's `icon` line as the person, on the version it read. */
  private async saveFile(files: StorageSession, node: StorageNode, edit: (text: string) => string): Promise<{ node: StorageNode; version: number; text: string }> {
    for (let attempt = 1; ; attempt++) {
      try {
        const content = await files.readContent(node.id, undefined, { maxBytes: MAX_TASK_FILE_BYTES });
        const text = decodeText(content.bytes);
        if (text === null) throw invalid("This file isn't text, so its icon can't be saved in it.");
        const next = edit(text);
        if (next === text) return { node, version: content.version ?? node.version ?? 0, text };
        const saved = await files.saveContent(node.id, content.version ?? node.version ?? 0, Buffer.from(next), mediaTypeFor(node.name));
        return { node: saved.node, version: saved.version.version, text: next };
      } catch (error) {
        if (error instanceof StorageError && error.status === 409 && attempt < SAVE_ATTEMPTS) continue;
        if (error instanceof AppError) throw error;
        throw storageProblem(error, node.name);
      }
    }
  }

  private async saveTaskIcon(files: StorageSession, workspaceId: string, node: StorageNode, icon: string | null): Promise<void> {
    const saved = await this.saveFile(files, node, (text) => updateTaskFile(text, { icon }, node.name));
    // The API's own writes reach the index at once (contracts/tasks-api.md, "Index").
    await this.index.writeTask({ ...fileRefOf(workspaceId, saved.node), version: saved.version }, parseTaskFile(saved.text, saved.node.name));
  }

  private async saveProjectIcon(files: StorageSession, workspaceId: string, node: StorageNode, icon: string | null): Promise<void> {
    const saved = await this.saveFile(files, node, (text) => updateProjectFile(text, { icon }));
    await this.index.writeProject({ ...fileRefOf(workspaceId, saved.node), version: saved.version }, parseProjectFile(saved.text));
  }

  /** design.json's `icon`, and item_icons' copy of it. False when `folderId` isn't a design. */
  private async saveDesignIcon(files: StorageSession, workspaceId: string, folderId: string, icon: string | null): Promise<boolean> {
    const designFiles = new DesignFiles(files);
    let design;
    try {
      design = await designFiles.resolve(folderId);
    } catch (error) {
      if (error instanceof DesignError) return false;
      throw storageProblem(error, 'The design');
    }
    try {
      await designFiles.updateManifest(design, (manifest) => {
        const next = { ...manifest };
        if (icon === null) delete next.icon;
        else next.icon = icon;
        return next;
      });
    } catch (error) {
      if (error instanceof DesignError) throw new AppError(error.status === 403 ? 'forbidden' : 'invalid', error.message, error.status);
      throw storageProblem(error, design.name);
    }
    await this.designs.copyIcon(workspaceId, { design, icon });
    return true;
  }
}

const tooLarge = () => new AppError('invalid', 'That image is larger than 5 MB. Pick a smaller one.', 413);
