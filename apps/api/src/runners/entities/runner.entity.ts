import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { RunnerServes, RunnerWhenAway } from '../lib/runner-types.js';

/**
 * A remote runner (contracts/remote-runners.md): the runner on a customer's own machine, which
 * dials out to the API with its token. The token is kept as its SHA-256 only. A revoked runner
 * stays, so its runs keep naming it.
 */
@Entity({ name: 'runners' })
// Names are unique among a workspace's runners that aren't revoked, and among a person's Macs, regardless of case (created in the migrations).
@Index('uq_runners_workspace_id_lower_name', { synchronize: false })
@Index('uq_runners_workspace_id_personal_user_id_lower_name', { synchronize: false })
@Check('chk_runners_when_away_in_ask_wait', `"when_away" IS NULL OR "when_away" IN ('ask', 'wait')`)
export class Runner {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  name: string;

  /** SHA-256 of the runner token, in hex. */
  @Column({ type: 'text', unique: true })
  tokenHash: string;

  /** `ofrn_` and the next 7 characters, to tell tokens apart. */
  @Column({ type: 'text' })
  tokenStart: string;

  /** When it last sent a heartbeat or polled for work. */
  @Column({ type: 'timestamptz', nullable: true })
  lastSeenAt: Date | null;

  /** The runner's version, from its last heartbeat. */
  @Column({ type: 'text', nullable: true })
  version: string | null;

  /** What its last heartbeat said it can do. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  serves: Partial<RunnerServes>;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  revokedBy: string | null;

  /**
   * A person's own Mac (contracts/remote-runners.md, "A person's Mac"): it takes only that
   * person's own task and chat runs (`where: "mac:<id>"`). Null for a workspace runner.
   */
  @Column({ type: 'uuid', nullable: true })
  personalUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'personal_user_id' })
  person?: Relation<User>;

  /** A Mac's "If this Mac sleeps": `ask` or `wait`. Null for a workspace runner. */
  @Column({ type: 'text', nullable: true })
  whenAway: RunnerWhenAway | null;

  @Column({ type: 'uuid', nullable: true })
  createdBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
