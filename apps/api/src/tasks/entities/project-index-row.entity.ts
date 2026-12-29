import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import type { IndexedAuthor } from './task-index-row.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * One project: a folder in a team folder with a project.md. Rows are rebuilt from the files
 * like the task index; `id` stays the same for as long as the project.md file exists, and when the
 * file was deleted and is brought back (`project_ids`).
 */
@Entity({ name: 'project_index' })
@Index(['workspaceId', 'folderKey'])
export class ProjectIndexRow {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid' })
  rootId: string;

  /** project.md. */
  @Column({ type: 'uuid', unique: true })
  fileNodeId: string;

  /** The project's folder. */
  @Column({ type: 'uuid', nullable: true })
  folderNodeId: string | null;

  /** The folder's path, "/Marketing/Projects/Spring launch". */
  @Column({ type: 'text' })
  path: string;

  /** `path` in lower case: matches `task_index.project_key`. */
  @Column({ type: 'text' })
  folderKey: string;

  /** The project.md version this row was read from. */
  @Column({ type: 'integer' })
  version: number;

  /** The folder's name. */
  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text', nullable: true })
  status: string | null;

  /** "user:<id>". */
  @Column({ type: 'text', nullable: true })
  lead: string | null;

  /** YYYY-MM-DD. */
  @Column({ type: 'text', nullable: true })
  targetDate: string | null;

  /** Why project.md could not be read, or null. */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  /** project.md's `icon` (contracts/icons-and-design-links.md). */
  @Column({ type: 'text', nullable: true })
  icon: string | null;

  @Column({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'jsonb', nullable: true })
  updatedBy: IndexedAuthor | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  indexedAt: Date;

  /** The last storage change event applied to this row (its `seq`); older events are ignored. */
  @Column({ type: 'bigint', nullable: true })
  eventSeq: string | null;
}
