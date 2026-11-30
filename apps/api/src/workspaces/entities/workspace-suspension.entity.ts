import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { SUSPENSION_SOURCES, type SuspensionSource } from '../lib/suspensions.js';
import { Workspace } from './workspace.entity.js';

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * A workspace's suspension by the server's admins (contracts/product-api.md, "Suspended
 * workspaces"): who, when and why, and who lifted it. Every one is kept; a workspace is suspended
 * while it has one not lifted (at most one, by the partial unique index).
 */
@Entity({ name: 'workspace_suspensions' })
@Index('uq_workspace_suspensions_live', ['workspaceId'], { unique: true, where: '"lifted_at" IS NULL' })
@Check(`"source" IN (${list(SUSPENSION_SOURCES)})`)
@Check(`"lift_source" IS NULL OR "lift_source" IN (${list(SUSPENSION_SOURCES)})`)
export class WorkspaceSuspension {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Why, in the admin's words: never shown to members. */
  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  suspendedAt: Date;

  /** Null for the host's command without `--by`. */
  @Column({ type: 'uuid', nullable: true })
  suspendedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'suspended_by' })
  suspender?: Relation<User>;

  /** Their name then, kept when the account goes. */
  @Column({ type: 'text' })
  suspendedByName: string;

  /** `web` (a server admin, signed in) or `host` (the API image's command). */
  @Column({ type: 'text' })
  source: SuspensionSource;

  @Column({ type: 'timestamptz', nullable: true })
  liftedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  liftedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'lifted_by' })
  lifter?: Relation<User>;

  @Column({ type: 'text', nullable: true })
  liftedByName: string | null;

  @Column({ type: 'text', nullable: true })
  liftSource: SuspensionSource | null;
}
