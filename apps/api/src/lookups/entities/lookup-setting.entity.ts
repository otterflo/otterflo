import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A workspace's lookup settings (contracts/lookups.md, "Entities and migration"): its monthly cap
 * and whether new team folders start with lookups on. No row: no cap, new folders on.
 */
@Entity({ name: 'lookup_settings' })
export class LookupSetting {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Cents a month, at most, for every lookup together; null: no cap. */
  @Column({ type: 'numeric', precision: 16, scale: 4, nullable: true })
  monthlyCapCents: string | null;

  @Column({ type: 'boolean', default: true })
  newTeamFoldersOn: boolean;

  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater?: Relation<User>;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
