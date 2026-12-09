import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A workspace whose `tasks` and `projects` folders become `Tasks` and `Projects` once
 * (contracts/tasks-api.md, "The projects folder"): every workspace from before 2026-12-08 has a
 * row, and none made since. The rename takes the row's lease while it works, so API instances
 * never rename one workspace at once, and `doneAt` says it ran.
 */
@Entity({ name: 'folder_case_renames' })
export class FolderCaseRename {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** When the rename ran; null while it waits. */
  @Column({ type: 'timestamptz', nullable: true })
  doneAt: Date | null;

  /** Until when an API instance holds the workspace's rename. */
  @Column({ type: 'timestamptz', nullable: true })
  leaseUntil: Date | null;

  /** Folders renamed. */
  @Column({ type: 'integer', default: 0 })
  renamed: number;

  /** Folders that kept their names (the storage service said no). */
  @Column({ type: 'integer', default: 0 })
  kept: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
