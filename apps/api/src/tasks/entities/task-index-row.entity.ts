import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/** Who saved a change, as the storage service records it. */
export interface IndexedAuthor {
  userId: string;
  name: string;
  agent: { id: string; name: string } | null;
}

/**
 * One task file (a Markdown file in a tasks/ folder), as the board reads it. The files are the truth: rows are
 * rebuilt from storage change events, and from the files by a reindex. A file that doesn't
 * parse keeps its row, with `error` set.
 */
@Entity({ name: 'task_index' })
@Index(['workspaceId', 'taskId'])
@Index(['workspaceId', 'rootId', 'status'])
@Index(['workspaceId', 'projectKey'])
// A task lead's helper tasks, by their `parent` (created by a migration: partial).
@Index('idx_task_index_workspace_id_parent', { synchronize: false })
export class TaskIndexRow {
  /** The file's node in the storage service. */
  @PrimaryColumn({ type: 'uuid' })
  nodeId: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The team folder the file is in. */
  @Column({ type: 'uuid' })
  rootId: string;

  /** The tasks/ folder. */
  @Column({ type: 'uuid', nullable: true })
  parentId: string | null;

  @Column({ type: 'text' })
  path: string;

  /** The lower-cased path of the folder that holds tasks/: matches `project_index.folder_key`. */
  @Column({ type: 'text' })
  projectKey: string;

  /** The file version this row was read from. */
  @Column({ type: 'integer' })
  version: number;

  /** The readable ID, "MKT-12". Null when the file has none. */
  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  @Column({ type: 'integer', nullable: true })
  taskNumber: number | null;

  @Column({ type: 'text' })
  title: string;

  @Column({ type: 'text', nullable: true })
  status: string | null;

  @Column({ type: 'text', nullable: true })
  priority: string | null;

  /** "user:<id>" or "agent:<id>". */
  @Column({ type: 'text', nullable: true })
  assignee: string | null;

  /** "user:<id>": who approves the task. */
  @Column({ type: 'text', nullable: true })
  reviewer: string | null;

  /** "user:<id>". */
  @Column({ type: 'text', nullable: true })
  startedBy: string | null;

  @Column({ type: 'text', array: true, default: '{}' })
  labels: string[];

  /** YYYY-MM-DD. */
  @Column({ type: 'text', nullable: true })
  due: string | null;

  /** The workspace path of the design's folder the task tracks. */
  @Column({ type: 'text', nullable: true })
  design: string | null;

  /** The front matter's `icon` (contracts/icons-and-design-links.md). */
  @Column({ type: 'text', nullable: true })
  icon: string | null;

  /** The task whose run started this one's agent ("DEV-12", contracts/agent-swarms.md, "Task"), from the front matter's `parent`. */
  @Column({ type: 'text', nullable: true })
  parent: string | null;

  /** A fractional index; compare with COLLATE "C". */
  @Column({ type: 'text', nullable: true })
  rank: string | null;

  @Column({ type: 'text', default: '' })
  description: string;

  /** Why the file is not a valid task, in plain words, or null. */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  /** The file read only by recovering a slip (contracts/tasks-api.md, "Files that don't read cleanly"). */
  @Column({ type: 'boolean', default: false })
  recovered: boolean;

  /** The fields of the file's last version that read cleanly (lib/last-good.ts), or null when none did. */
  @Column({ type: 'jsonb', nullable: true })
  lastGood: Record<string, unknown> | null;

  /** That version. */
  @Column({ type: 'integer', nullable: true })
  lastGoodVersion: number | null;

  /** The fields this row shows from the last good read, because the file's version can't give them. */
  @Column({ type: 'text', array: true, default: '{}' })
  unreadFields: string[];

  @Column({ type: 'timestamptz', nullable: true })
  createdAt: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  createdBy: IndexedAuthor | null;

  @Column({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'jsonb', nullable: true })
  updatedBy: IndexedAuthor | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  indexedAt: Date;

  /**
   * When this file first claimed its ID. Among the files in the ID's team folder, the earliest
   * claim owns the ID when its registered file is gone (`task_ids`), so moving an older file in
   * wins nothing.
   */
  @Column({ type: 'timestamptz', nullable: true })
  idClaimedAt: Date | null;

  /** The last storage change event applied to this row (its `seq`); older events are ignored. */
  @Column({ type: 'bigint', nullable: true })
  eventSeq: string | null;
}
