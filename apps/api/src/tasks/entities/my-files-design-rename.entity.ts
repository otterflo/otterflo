import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { DesignRename } from '../../design/lib/legacy-designs.js';

/**
 * A person whose own My files may hold designs made before 2026-12-03, renamed once as the person
 * (contracts/design.md, "The one-time rename"), after their signed-in session next gets a storage
 * token: everyone with My files when it was released has a row, and no one since. The rename takes
 * the row's lease while it works, and `doneAt` says it ran.
 */
@Entity({ name: 'my_files_design_renames' })
export class MyFilesDesignRename {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** When the rename ran; null while it waits. */
  @Column({ type: 'timestamptz', nullable: true })
  doneAt: Date | null;

  /** Until when an API instance holds the person's rename. */
  @Column({ type: 'timestamptz', nullable: true })
  leaseUntil: Date | null;

  /** Designs renamed without `.design`. */
  @Column({ type: 'integer', default: 0 })
  renamed: number;

  /** Designs that kept their names (a name taken), as the last pass found them. */
  @Column({ type: 'integer', default: 0 })
  kept: number;

  /** Renames made, or about to be, whose references and files aren't seen to yet: they finish on the next pass. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  following: DesignRename[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
