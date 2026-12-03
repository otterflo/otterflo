import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A folder's move whose path references are still to follow: the folder, its team folder, and
 * where it was going. `kind: 'design'` is a legacy design's rename (contracts/design.md, "The
 * one-time rename"), whose artboard files, design.json and index.html are seen to after it.
 */
export interface PendingFollow {
  nodeId: string;
  rootId: string;
  from: string;
  to: string;
  kind?: 'project' | 'design';
}

/**
 * A workspace whose projects move into their team's projects folder once (contracts/tasks-api.md,
 * "The projects folder"): every workspace from before that folder has a row, and none made since.
 * The move takes the row's lease while it works, so API instances never move one workspace at
 * once, and `doneAt` says it ran.
 */
@Entity({ name: 'project_folder_moves' })
export class ProjectFolderMove {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** When the move ran; null while it waits. */
  @Column({ type: 'timestamptz', nullable: true })
  doneAt: Date | null;

  /** Until when an API instance holds the workspace's move. */
  @Column({ type: 'timestamptz', nullable: true })
  leaseUntil: Date | null;

  /** Project folders moved into projects/. */
  @Column({ type: 'integer', default: 0 })
  moved: number;

  /** Project folders that stayed where they were (a name taken in projects/, or a folder the move couldn't reach). */
  @Column({ type: 'integer', default: 0 })
  kept: number;

  /**
   * Moves made, or about to be, whose path references aren't rewritten yet (FolderMovesService):
   * recorded before each move and cleared once its references follow, so they still follow after
   * a restart part way.
   */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  following: PendingFollow[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
