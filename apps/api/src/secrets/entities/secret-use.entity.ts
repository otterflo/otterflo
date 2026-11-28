import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * The audit trail (contracts/secrets.md, "Audit trail"): a secret given to a run. Rows stay when
 * the secret or the run is gone (no foreign keys to them), and go with the workspace.
 */
@Entity({ name: 'secret_uses' })
@Index('idx_secret_uses_secret_id_used_at', { synchronize: false })
export class SecretUseEntry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid' })
  secretId: string;

  /** The secret's name when it was used. */
  @Column({ type: 'text' })
  name: string;

  @Index()
  @Column({ type: 'uuid' })
  runId: string;

  /** The kind of use the run was (`chats`, `routines`, …). */
  @Column({ type: 'text' })
  use: string;

  /** The `use_secret` card that allowed it, in a chat. */
  @Column({ type: 'uuid', nullable: true })
  approvalId: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  usedAt: Date;
}
