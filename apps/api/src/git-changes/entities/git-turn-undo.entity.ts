import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { GithubTaskBranch } from '../../github/entities/github-task-branch.entity.js';
import { RepoMount } from '../../github/entities/repo-mount.entity.js';
import { Run } from '../../runs/entities/run.entity.js';
import { User } from '../../users/entities/user.entity.js';
import type { UndoMode, UndoState } from '../lib/change-types.js';

/**
 * "Undo this turn" in one repo (contracts/git-changes.md, "Undo this turn"): a drop of a turn not
 * pushed, applied by the session's next run, or a revert of a pushed one, done by a server runner
 * in its mirror. Once per run, turn and mount, unless the last one failed.
 */
@Entity({ name: 'git_turn_undos' })
// Unique on (run, turn, mount) where `state` isn't `failed` (made in the migration).
@Index('uq_git_turn_undos_run_turn_mount', { synchronize: false })
@Index('idx_git_turn_undos_session_id_pending', ['sessionId'], { where: `"state" = 'pending'` })
@Check('chk_git_turn_undos_mode', `"mode" IN ('drop', 'revert')`)
@Check('chk_git_turn_undos_state', `"state" IN ('pending', 'done', 'conflict', 'failed', 'moot')`)
export class GitTurnUndo {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'uuid' })
  runId: string;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  @Column({ type: 'integer' })
  turn: number;

  @Column({ type: 'uuid' })
  mountId: string;
  @ManyToOne(() => RepoMount, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mount_id' })
  mount?: Relation<RepoMount>;

  @Column({ type: 'uuid' })
  branchId: string;
  @ManyToOne(() => GithubTaskBranch, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'branch_id' })
  branchRow?: Relation<GithubTaskBranch>;

  @Column({ type: 'text' })
  mode: UndoMode;

  @Column({ type: 'text' })
  state: UndoState;

  /** The reverting commit (revert), or the checkout's "Undo:" commit (drop). */
  @Column({ type: 'text', nullable: true })
  sha: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  conflictFiles: string[];

  @Column({ type: 'text', nullable: true })
  message: string | null;

  @Column({ type: 'uuid', nullable: true })
  requestedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'requested_by' })
  requester?: Relation<User> | null;

  /** A drop's: the session whose checkout holds the turn. */
  @Column({ type: 'uuid', nullable: true })
  sessionId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  settledAt: Date | null;
}
