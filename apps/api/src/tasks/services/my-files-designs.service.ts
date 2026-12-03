import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { KitReader } from '../../design/lib/design-files.js';
import { type DesignRename, findLegacyDesigns, type LegacyRenameSteps, renameLegacyDesign, tidyRenamedDesign } from '../../design/lib/legacy-designs.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { StorageTokenHooks } from '../../tokens/services/storage-token-hooks.js';
import { SystemStorageService } from '../../tokens/services/system-storage.service.js';
import { folderKey } from '../lib/task-paths.js';
import { type FollowedMove, FolderMovesService } from './folder-moves.service.js';
import { isTransient } from './task-index.consumer.js';
import { TaskStorageService } from './task-storage.js';

/** A person's rename holds their row this long. */
const LEASE = "interval '10 minutes'";
/** Postgres: relation does not exist (the migration hasn't run). */
const UNDEFINED_TABLE = '42P01';

const codeOf = (error: unknown) => (error as { driverError?: { code?: string } } | null)?.driverError?.code;

/** A person's row, by workspace and user. */
interface Row {
  workspaceId: string;
  userId: string;
}

/** What one pass over a person's My files did. */
export interface MyFilesRename {
  /** It ran to the end: it won't run again. False while a run works in one of the designs. */
  done: boolean;
  renamed: Array<{ from: string; to: string; followed: FollowedMove }>;
  kept: Array<{ path: string; reason: string }>;
  /** The active runs working in one of the designs: the rename waits for the person's next token. */
  waiting: string[];
}

/**
 * The one-time rename of designs made before 2026-12-03 (contracts/design.md, "The one-time
 * rename") in a person's own My files, which Otterflo itself never reaches: done as the person,
 * with their own access, after their signed-in session gets a storage token (StorageTokenHooks), at
 * most once per person and workspace (`my_files_design_renames`: everyone with My files when it was
 * released has a row; the row's lease keeps two tokens at once from renaming together). It never
 * holds up the token's answer; a pass that fails, or waits for a run working in one of the designs,
 * goes on at the person's next token.
 *
 * The same steps as in team folders (ProjectsFolderMoveService): design.json first when a design
 * has none, `<name>.design` renamed `<name>` (a name taken stays as it is, logged), what names it by
 * its path follows (FolderMovesService.followMove), then its `<id>.html` artboard files are renamed
 * after their artboards, design.json records them in `files`, and index.html is written. Every
 * change is the person's own, with no agent: a token that lists, reads and writes their My files
 * alone, and one that lists and reads the brand kit's team folder, when they reach it.
 */
@Injectable()
export class MyFilesDesignsService implements OnModuleInit {
  private readonly logger = new Logger(MyFilesDesignsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly hooks: StorageTokenHooks,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly system: SystemStorageService,
    private readonly folderMoves: FolderMovesService,
    private readonly taskStorage: TaskStorageService,
  ) {}

  onModuleInit(): void {
    this.hooks.add(async (actor, workspaceId) => {
      await this.renameFor(actor, workspaceId);
    });
  }

  /**
   * Renames the person's own My files designs from before, now, as them. Null when nothing waits for
   * it (done already, a person without My files then, another token holds it) or the caller isn't a
   * signed-in person.
   */
  async renameFor(actor: Actor, workspaceId: string): Promise<MyFilesRename | null> {
    if (actor.apiKey || actor.run || actor.connection) return null;
    if (!(await this.claim(workspaceId, actor.userId))) return null;
    try {
      return await this.run(actor, workspaceId);
    } catch (error) {
      await this.release(workspaceId, actor.userId);
      throw error;
    }
  }

  private async claim(workspaceId: string, userId: string): Promise<boolean> {
    try {
      // An UPDATE answers [rows, count].
      const [rows]: [unknown[], number] = await this.dataSource.query(
        `UPDATE my_files_design_renames SET lease_until = now() + ${LEASE}, updated_at = now()
         WHERE workspace_id = $1 AND user_id = $2 AND done_at IS NULL AND (lease_until IS NULL OR lease_until < now())
         RETURNING workspace_id`,
        [workspaceId, userId],
      );
      return rows.length > 0;
    } catch (error) {
      if (codeOf(error) === UNDEFINED_TABLE) return false;
      throw error;
    }
  }

  private async release(workspaceId: string, userId: string): Promise<void> {
    await this.dataSource
      .query(`UPDATE my_files_design_renames SET lease_until = NULL, updated_at = now() WHERE workspace_id = $1 AND user_id = $2 AND done_at IS NULL`, [
        workspaceId,
        userId,
      ])
      .catch(() => undefined);
  }

  private async run(actor: Actor, workspaceId: string): Promise<MyFilesRename> {
    const result: MyFilesRename = { done: false, renamed: [], kept: [], waiting: [] };
    // Their own access, to their own My files alone, as them (no agent, no device).
    const access = await this.storageAccess.issue(actor, workspaceId, undefined, { onlyRoots: [], myFiles: 'write' });
    const rootId = Object.keys(access.roots)[0];
    const session = this.storage.withToken(access.token);
    const row = { workspaceId, userId: actor.userId };
    const kitReader = this.kitReader(actor, workspaceId);
    const after = (rename: DesignRename) => this.follow(actor, workspaceId, session, rename, kitReader);

    // Renames a pass before made but didn't see through.
    for (const pending of await this.following(row)) {
      let node: StorageNode | null;
      try {
        node = await session.node(pending.nodeId);
      } catch (error) {
        if (isTransient(error)) throw error;
        node = null;
      }
      if (!node || node.rootId !== pending.rootId || folderKey(node.path) === folderKey(pending.from)) await this.followed(row, pending.nodeId);
      else result.renamed.push({ from: pending.from, to: node.path, followed: await after({ ...pending, to: node.path }) });
    }

    const found = rootId ? await findLegacyDesigns(session, rootId) : [];
    result.waiting = await this.folderMoves.activeRunsIn(workspaceId, found.map((design) => design.path));
    if (result.waiting.length) {
      this.logger.log(`My files designs of ${actor.userId} in workspace ${workspaceId} wait for ${result.waiting.length} active runs`);
      await this.release(workspaceId, actor.userId);
      return result;
    }
    const steps: LegacyRenameSteps<FollowedMove> = {
      mover: session,
      following: (rename) => this.record(row, rename),
      followed: (nodeId) => this.followed(row, nodeId),
      after,
      keep: (path, reason) => {
        this.logger.warn(`My files designs of ${actor.userId} in workspace ${workspaceId}: ${path} keeps its name: ${reason}`);
        result.kept.push({ path, reason });
      },
    };
    for (const design of found) {
      const renamed = await renameLegacyDesign(design, rootId!, steps);
      if (renamed) result.renamed.push(renamed);
    }
    result.done = true;
    await this.dataSource.query(
      `UPDATE my_files_design_renames SET done_at = now(), lease_until = NULL, kept = $3, updated_at = now() WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, actor.userId, result.kept.length],
    );
    if (result.renamed.length || result.kept.length) {
      this.logger.log(`My files designs of ${actor.userId} in workspace ${workspaceId}: ${result.renamed.length} renamed without .design, ${result.kept.length} kept their names`);
    }
    return result;
  }

  /** Renames recorded before they were made, and not seen through yet. */
  private async following(row: Row): Promise<DesignRename[]> {
    const rows: Array<{ following: DesignRename[] }> = await this.dataSource.query(
      `SELECT following FROM my_files_design_renames WHERE workspace_id = $1 AND user_id = $2`,
      [row.workspaceId, row.userId],
    );
    return rows[0]?.following ?? [];
  }

  /** Records a rename about to be made, before it is. */
  private async record(row: Row, rename: DesignRename): Promise<void> {
    await this.dataSource.query(`UPDATE my_files_design_renames SET following = following || $3::jsonb, updated_at = now() WHERE workspace_id = $1 AND user_id = $2`, [
      row.workspaceId,
      row.userId,
      JSON.stringify([rename]),
    ]);
  }

  /** A rename seen through (or that never happened): no longer pending. */
  private async followed(row: Row, nodeId: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE my_files_design_renames SET following = COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(following) e WHERE e->>'nodeId' <> $3), '[]'::jsonb),
         updated_at = now() WHERE workspace_id = $1 AND user_id = $2`,
      [row.workspaceId, row.userId, nodeId],
    );
  }

  /** After a design's rename: what names it by its path follows, its own files are seen to, and the rename is no longer pending. */
  private async follow(actor: Actor, workspaceId: string, session: StorageSession, rename: DesignRename, kitReader: KitReader): Promise<FollowedMove> {
    const row = { workspaceId, userId: actor.userId };
    const followed = await this.folderMoves.followMove(
      { workspaceId, from: { rootId: rename.rootId, path: rename.from }, to: { rootId: rename.rootId, path: rename.to } },
      // A task file naming it is rewritten as the person too.
      () => this.taskStorage.as(actor, workspaceId),
    );
    const stays = await tidyRenamedDesign(session, session, rename.nodeId, kitReader);
    if (stays) this.logger.warn(`My files designs of ${actor.userId} in workspace ${workspaceId}: ${rename.to}'s files stay as they are: ${stays}`);
    await this.dataSource.query(`UPDATE my_files_design_renames SET renamed = renamed + 1, updated_at = now() WHERE workspace_id = $1 AND user_id = $2`, [
      workspaceId,
      actor.userId,
    ]);
    await this.followed(row, rename.nodeId);
    return followed;
  }

  /**
   * The brand kit, for index.html: read as the person, listing and reading the kit's team folder
   * alone, when they reach it (they do General); a kit anywhere else isn't read.
   */
  private kitReader(actor: Actor, workspaceId: string): KitReader {
    return async (folder) => {
      const team = await this.system.teamFolderNamed(workspaceId, folder.split('/').filter(Boolean)[0] ?? '');
      if (!team) return null;
      const access = await this.storageAccess.issue(actor, workspaceId, undefined, { onlyRoots: [team.rootId], writeRoots: [] });
      return Object.keys(access.roots).length ? this.storage.withToken(access.token) : null;
    };
  }
}
