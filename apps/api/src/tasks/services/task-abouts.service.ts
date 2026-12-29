import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { fileOpen, KNOWN_FILE } from '../../chats/lib/about-files.js';
import { type AboutItem, AboutKindsService, type AboutPerson, type AboutReader } from '../../chats/services/about-kinds.service.js';
import type { AboutThing } from '../../chats/lib/message-about.js';
import { nameInQuotes } from '../../common/lib/quoted-text.js';
import { parseTaskId } from '../lib/task-file.js';
import { ProjectsService } from './projects.service.js';
import { TaskAccessService } from './task-access.service.js';
import { TaskIndexService } from './task-index.service.js';

/**
 * Messages about a task or a project (contracts/product-api.md, "What a message is about"): for who
 * can open its file or folder, as their own pages are, in the team folder it is in now too.
 */
@Injectable()
export class TaskAboutsService {
  constructor(
    kinds: AboutKindsService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: TaskAccessService,
    private readonly index: TaskIndexService,
    private readonly projects: ProjectsService,
  ) {
    kinds.set('task', {
      resolve: (id, person) => this.task(id, person),
      visible: (items, reader) => this.open(items, reader, 'task_index', 'node_id', ({ about }) => about.file?.nodeId ?? null),
    });
    kinds.set('project', {
      resolve: (id, person) => this.project(id, person),
      visible: (items, reader) => this.open(items, reader, 'project_index', 'id', ({ about }) => about.id),
    });
  }

  private async task(id: string, { actor, workspaceId }: AboutPerson): Promise<AboutThing | null> {
    const taskId = parseTaskId(id)?.id;
    if (!taskId) return null;
    const scope = await this.access.scope(actor, workspaceId);
    const row = await this.index.findTask(workspaceId, taskId, scope.rootIds);
    if (!row?.task_id) return null;
    const name = row.title.trim() || row.task_id;
    return this.inFolder(row.task_id, name, { nodeId: row.node_id, rootId: row.root_id }, `the task ${row.task_id} ${nameInQuotes(name)}`);
  }

  private async project(id: string, { actor, workspaceId }: AboutPerson): Promise<AboutThing | null> {
    const { row } = await this.projects.find(actor, id);
    if (row.workspace_id !== workspaceId) return null;
    return this.inFolder(row.id, row.name, { nodeId: row.folder_node_id ?? row.file_node_id, rootId: row.root_id }, `the project ${nameInQuotes(row.name)}`);
  }

  private inFolder(id: string, name: string, file: { nodeId: string; rootId: string }, said: string): AboutThing {
    return { id, name, file, rule: KNOWN_FILE, uses: { roots: [file.rootId] }, said };
  }

  /** One query for the team folder each is in now, by its index. */
  private async open(
    items: readonly AboutItem[],
    reader: AboutReader,
    table: 'task_index' | 'project_index',
    key: 'node_id' | 'id',
    keyOf: (item: AboutItem) => string | null,
  ): Promise<boolean[]> {
    const rows: Array<{ key: string; root_id: string }> = await this.dataSource.query(
      `SELECT "${key}" AS "key", "root_id" FROM "${table}" WHERE "workspace_id" = $1 AND "${key}" = ANY($2::uuid[])`,
      [reader.workspaceId, [...new Set(items.map(keyOf))]],
    );
    const now = new Map(rows.map((row) => [row.key, row.root_id]));
    return items.map((item) => fileOpen(item, reader.roots, now.get(keyOf(item) ?? '') ?? null));
  }
}
