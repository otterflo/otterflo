import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, actorAgent } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { DesignError, DesignFiles, type DesignRef } from '../../design/lib/design-files.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import { DesignEventsService } from '../../design/services/design-events.service.js';
import { DesignFilesService, httpError } from '../../design/services/design-files.service.js';
import { DesignIndexService } from '../../design/services/design-index.service.js';
import { readDesignPath } from '../../tasks/lib/design-path.js';
import type { TaskDto } from '../../tasks/dto/tasks.dto.js';
import { TaskDesignLinks } from '../../tasks/services/task-design-links.js';
import { TaskRemovals } from '../../tasks/services/task-removals.js';
import { type Acting, TasksService } from '../../tasks/services/tasks.service.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import type { LinkedDesignDto, LinkedTaskDto } from '../dto/design-links.dto.js';
import { linkedTasks } from '../lib/linked-tasks.js';

/** Links a task keeps at most. */
export const MAX_LINKS = 50;
/** Designs update_task links or unlinks in one call at most. */
export const MAX_TOOL_LINKS = 20;
/** Linked designs the task list gives for each task at most: what a card can show. */
export const LISTED_LINKS = 4;

interface LinkRow {
  design_node_id: string;
  created_at: Date;
}

/**
 * Task design links (contracts/icons-and-design-links.md, "Task design links"): a task (by its
 * readable ID) linked to designs (by their folders' node ids) in task_design_links, so a rename or
 * a move on either side changes nothing. The task's front matter `design:` (a design request)
 * counts as a link too. Each reader sees only the designs they may see.
 */
@Injectable()
export class DesignLinksService implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tasks: TasksService,
    private readonly designFiles: DesignFilesService,
    private readonly designIndex: DesignIndexService,
    private readonly designEvents: DesignEventsService,
    private readonly storageAccess: StorageAccessService,
    private readonly removals: TaskRemovals,
    private readonly taskLinks: TaskDesignLinks,
  ) {}

  onModuleInit(): void {
    // A task whose file is deleted, with no other file holding its ID, loses its links.
    this.removals.set(async ({ workspaceId, taskIds }) => {
      await this.dataSource.query(`DELETE FROM task_design_links WHERE workspace_id = $1 AND task_id = ANY($2::text[])`, [workspaceId, taskIds]);
    });
    this.taskLinks.set({
      designIdsOf: (workspaceId, taskIds, rootIds) => this.designIdsOf(workspaceId, taskIds, rootIds),
      designPathsOf: (acting, workspaceId, taskId, storage) => this.designPathsForAgent(acting, workspaceId, taskId, storage),
      change: (acting, workspaceId, taskId, link, unlink, storage) => this.change(acting, workspaceId, taskId, link, unlink, storage),
    });
  }

  /** The task's linked designs the caller can see: the front matter's `design:` first, then by link time. */
  async designs(actor: Actor, taskId: string, workspaceId?: string, agent?: Acting['agent']): Promise<{ designs: LinkedDesignDto[] }> {
    const { workspace, task, files } = await this.open(actor, taskId, workspaceId, agent);
    return { designs: await this.list(workspace, task, files) };
  }

  /**
   * The task list's `designs` (`include=designs`), read from where each link says its design is
   * (ItemRefsConsumer keeps that current): asking the storage service would be a request per link.
   * The front matter's `design:` isn't among them; the task itself says it.
   */
  private async designIdsOf(workspaceId: string, taskIds: string[], rootIds: string[]): Promise<ReadonlyMap<string, string[]>> {
    const rows: Array<{ task_id: string; designs: string[] }> = await this.dataSource.query(
      `SELECT task_id, (array_agg(design_node_id ORDER BY created_at, design_node_id))[1:${LISTED_LINKS}] AS designs
       FROM task_design_links
       WHERE workspace_id = $1 AND task_id = ANY($2::text[]) AND design_root_id = ANY($3::uuid[])
       GROUP BY task_id`,
      [workspaceId, taskIds, rootIds],
    );
    return new Map(rows.map((row) => [row.task_id, row.designs]));
  }

  /**
   * get_task's `designs`: only designs the agent's own file token opens (`storage`; a task run's
   * reaches its team folder only), and only in the task's own team folder, so the step that
   * shows them is hidden from every chat reader who can't open them (contracts/chat-sharing.md,
   * "Hidden parts": get_task works in the task's team folder). Others aren't mentioned, not even
   * as a count.
   */
  async designPathsForAgent(acting: Acting, workspaceId: string, taskId: string, storage?: () => Promise<StorageSession>): Promise<string[]> {
    const { workspace, task, files } = await this.open(acting.actor, taskId, workspaceId, acting.agent);
    const rootId = await this.rootOfTask(task);
    if (!rootId) return [];
    const reader = storage ? new DesignFiles(await storage()) : files;
    const refs = await this.listRefs(workspace, task, reader);
    return refs.filter((ref) => ref.design.node.rootId === rootId).map((ref) => ref.design.path);
  }

  /** Links a design (a path or a folder's node id) to the task. Linking one already linked changes nothing. */
  async link(acting: Acting, taskId: string, design: string, workspaceId?: string): Promise<{ designs: LinkedDesignDto[] }> {
    const { workspace, task, files } = await this.open(acting.actor, taskId, workspaceId, acting.agent);
    await this.requireChange(acting.actor, workspace, task);
    const ref = await this.designOf(files, design);
    await this.save(workspace, task.id!, ref, acting.actor.userId);
    return { designs: await this.list(workspace, task, files) };
  }

  /** Removes a link; for the front matter's `design:`, clears that line (a new version of the task). */
  async unlink(acting: Acting, taskId: string, designNodeId: string, workspaceId?: string): Promise<{ designs: LinkedDesignDto[] }> {
    const { workspace, task, files } = await this.open(acting.actor, taskId, workspaceId, acting.agent);
    await this.requireChange(acting.actor, workspace, task);
    const fresh = await this.remove(acting, workspace, task, files, designNodeId);
    return { designs: await this.list(workspace, fresh, files) };
  }

  /**
   * Makes a design for the task, at the root of its project's folder (or its team folder without a
   * project), and links it.
   */
  async createAndLink(actor: Actor, taskId: string, input: { name: string; template?: string | null }, workspaceId?: string) {
    const { workspace, task, files } = await this.open(actor, taskId, workspaceId);
    await this.requireChange(actor, workspace, task);
    const folder = await this.tasks.folderOf(workspace, task.id!);
    if (!folder) throw notFound(`Task ${taskId} not found.`);
    let made;
    try {
      made = await files.createDesign({ folder: folder.path, name: input.name, template: input.template ?? null });
    } catch (error) {
      httpError(error);
    }
    await this.designEvents.publish(workspace, made.design.node.id, {
      type: 'design.changed',
      designNodeId: made.design.node.id,
      nodeIds: [made.design.node.id, made.manifestNode.id, ...made.artboards.map((a) => a.node.id)],
      at: new Date().toISOString(),
    });
    this.designIndex.schedule(workspace, made.design.node.id, actor.userId);
    await this.save(workspace, task.id!, made.design, actor.userId);
    const designs = await this.list(workspace, task, files);
    const design = designs.find((item) => item.nodeId === made.design.node.id) ?? linkedDesign(made.design, 'link');
    return { design, designs };
  }

  /** The tasks linked to a design the caller can see, by ID. */
  async tasksOf(actor: Actor, workspaceId: string, designNodeId: string): Promise<{ tasks: LinkedTaskDto[] }> {
    const { design } = await this.designFiles.designForActor(actor, workspaceId, designNodeId);
    const rows = await linkedTasks((sql, params) => this.dataSource.query(sql, params), workspaceId, actor.userId, design.node.id, design.path);
    return {
      tasks: rows.map((row) => ({
        id: row.task_id,
        title: row.title,
        status: row.status,
        nodeId: row.node_id,
        path: row.path,
        icon: row.icon,
      })),
    };
  }

  /**
   * update_task's `linkDesigns` and `unlinkDesigns`: every path is checked before anything is
   * saved, with the agent's own file token (`storage`) when it has one.
   */
  async change(acting: Acting, workspaceId: string, taskId: string, link: string[], unlink: string[], storage?: () => Promise<StorageSession>): Promise<void> {
    if (link.length + unlink.length > MAX_TOOL_LINKS * 2) throw invalid(`Link or unlink at most ${MAX_TOOL_LINKS} designs at once.`);
    const opened = await this.open(acting.actor, taskId, workspaceId, acting.agent);
    const { workspace, task } = opened;
    const files = storage ? new DesignFiles(await storage()) : opened.files;
    await this.requireChange(acting.actor, workspace, task);
    const toLink = await Promise.all(link.map((path) => this.designOf(files, path)));
    const toUnlink = await Promise.all(unlink.map((path) => this.designOf(files, path)));
    for (const ref of toLink) await this.save(workspace, task.id!, ref, acting.actor.userId);
    let current = task;
    for (const ref of toUnlink) current = await this.remove(acting, workspace, current, files, ref.node.id);
  }

  // --- helpers --------------------------------------------------------------------------------

  private async open(actor: Actor, taskId: string, workspaceId: string | undefined, agent?: Acting['agent']) {
    const workspace = await this.tasks.workspaceOf(actor, workspaceId);
    const task = await this.tasks.get(actor, taskId, workspace);
    if (!task.id) throw invalid('This file has no task ID yet, so designs can\'t be linked to it.');
    const files = await this.designFiles.forActor(actor, workspace, agent ?? actorAgent(actor) ?? undefined);
    return { workspace, task, files };
  }

  private async rootOfTask(task: TaskDto): Promise<string | null> {
    const rows: Array<{ root_id: string }> = await this.dataSource.query(`SELECT root_id FROM task_index WHERE node_id = $1`, [task.nodeId]);
    return rows[0]?.root_id ?? null;
  }

  /** Anyone who can change the task: they can write its team folder. */
  private async requireChange(actor: Actor, workspaceId: string, task: TaskDto): Promise<void> {
    const rootId = await this.rootOfTask(task);
    const { roots } = await this.storageAccess.issue(actor, workspaceId);
    if (!rootId || !(roots[rootId] ?? roots['*'] ?? []).includes('write')) throw forbidden(`You can't change ${task.id}.`);
  }

  /** A design the caller can see, by path or folder node id: 400 when it isn't a design, 404 when they can't see it. */
  private async designOf(files: DesignFiles, ref: string): Promise<DesignRef> {
    const value = ref.trim();
    const path = isUuid(value) ? value : readDesignPath(value);
    if (!path) throw invalid(`"${ref}" isn't the path of a design's folder.`);
    try {
      return await files.resolve(path);
    } catch (error) {
      if (error instanceof DesignError && error.status === 404) throw notFound(`No design at ${ref} that you can see.`);
      if (error instanceof DesignError && (error.status === 400 || error.status === 403)) throw invalid(`${ref} isn't a design: a design is a folder that holds design.json.`);
      httpError(error);
    }
  }

  private async save(workspaceId: string, taskId: string, design: DesignRef, userId: string): Promise<void> {
    await this.dataSource.transaction(async (tx) => {
      // One task's links at a time, so the cap holds when two people link at once.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('task_design_links:' || $1 || ':' || $2))`, [workspaceId, taskId]);
      const [{ count }]: Array<{ count: number }> = await tx.query(
        `SELECT count(*)::int AS count FROM task_design_links WHERE workspace_id = $1 AND task_id = $2 AND design_node_id <> $3`,
        [workspaceId, taskId, design.node.id],
      );
      if (count >= MAX_LINKS) throw invalid(`${taskId} has ${MAX_LINKS} linked designs, the most a task keeps.`);
      await tx.query(
        `INSERT INTO task_design_links (workspace_id, task_id, design_node_id, design_root_id, design_path, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (workspace_id, task_id, design_node_id) DO UPDATE SET design_root_id = EXCLUDED.design_root_id, design_path = EXCLUDED.design_path`,
        [workspaceId, taskId, design.node.id, design.node.rootId, design.path, userId],
      );
    });
  }

  /**
   * Removes one link, the front matter's `design:` included, when the caller can see the design:
   * a design they can't open is never touched (nor told of). Answers the task as it is after.
   */
  private async remove(acting: Acting, workspaceId: string, task: TaskDto, files: DesignFiles, designNodeId: string): Promise<TaskDto> {
    if (!isUuid(designNodeId) || !(await this.resolveQuietly(files, designNodeId))) return task;
    await this.dataSource.query(`DELETE FROM task_design_links WHERE workspace_id = $1 AND task_id = $2 AND design_node_id = $3`, [
      workspaceId,
      task.id,
      designNodeId,
    ]);
    if (task.design) {
      const request = await this.resolveQuietly(files, task.design);
      if (request?.node.id === designNodeId) return this.tasks.update(acting, task.id!, { design: null }, workspaceId);
    }
    return task;
  }

  /** The task's linked designs `files` opens (each reader's own): the rest are left out, not counted. */
  private async list(workspaceId: string, task: TaskDto, files: DesignFiles): Promise<LinkedDesignDto[]> {
    return (await this.listRefs(workspaceId, task, files)).map((ref) => linkedDesign(ref.design, ref.kind));
  }

  private async listRefs(workspaceId: string, task: TaskDto, files: DesignFiles): Promise<Array<{ design: DesignRef; kind: 'link' | 'request' }>> {
    const rows: LinkRow[] = await this.dataSource.query(
      `SELECT design_node_id, created_at FROM task_design_links WHERE workspace_id = $1 AND task_id = $2 ORDER BY created_at, design_node_id`,
      [workspaceId, task.id],
    );
    const request = task.design ? await this.resolveQuietly(files, task.design) : null;
    const linked = await Promise.all(rows.map((row) => this.resolveQuietly(files, row.design_node_id)));
    const out: Array<{ design: DesignRef; kind: 'link' | 'request' }> = [];
    if (request) out.push({ design: request, kind: 'request' });
    for (const design of linked) {
      if (design && design.node.id !== request?.node.id) out.push({ design, kind: 'link' });
    }
    return out;
  }

  /** A design the caller can see, or null (gone, not a design, or out of their reach). */
  private async resolveQuietly(files: DesignFiles, ref: string): Promise<DesignRef | null> {
    try {
      return await files.resolve(ref);
    } catch (error) {
      if (error instanceof DesignError && error.status !== 503) return null;
      throw error;
    }
  }
}

function linkedDesign(design: DesignRef, kind: 'link' | 'request'): LinkedDesignDto {
  return { nodeId: design.node.id, path: design.path, name: design.name.replace(/\.design$/i, ''), kind };
}
