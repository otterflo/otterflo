import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { GithubTaskBranch } from '../../github/entities/github-task-branch.entity.js';
import { RepoMount } from '../../github/entities/repo-mount.entity.js';
import { Run } from '../../runs/entities/run.entity.js';
import type { KeptFile, MoreFiles, ReportCommit } from '../lib/change-types.js';

/**
 * What one turn of a run changed in one repo's checkout (contracts/git-changes.md, "What is
 * stored"), as the runner worked it out at the turn's end: kept, so it outlives the sandbox. Saving
 * the same run, turn and mount again replaces it (a retry).
 */
@Entity({ name: 'git_turn_changes' })
@Unique('uq_git_turn_changes_run_turn_mount', ['runId', 'turn', 'mountId'])
@Index('idx_git_turn_changes_branch_id_created_at', ['branchId', 'createdAt'])
// History reads a workspace's turns by when they ended, and by when GitHub had them.
@Index('idx_git_turn_changes_workspace_id_created_at', ['workspaceId', 'createdAt'])
@Index('idx_git_turn_changes_workspace_id_pushed_at', ['workspaceId', 'pushedAt'])
export class GitTurnChange {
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

  /** The conversation's branch row (`github_task_branches.id`). */
  @Column({ type: 'uuid' })
  branchId: string;
  @ManyToOne(() => GithubTaskBranch, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'branch_id' })
  branchRow?: Relation<GithubTaskBranch>;

  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;

  /** `owner/name`. */
  @Column({ type: 'text' })
  repo: string;

  @Column({ type: 'text' })
  branch: string;

  @Column({ type: 'text' })
  baseBranch: string;

  @Column({ type: 'text' })
  startSha: string;

  @Column({ type: 'text' })
  endSha: string;

  @Column({ type: 'boolean' })
  startClean: boolean;

  @Column({ type: 'boolean' })
  endClean: boolean;

  /** The turn's start as a tree, when it started unclean: kept only in its checkout. */
  @Column({ type: 'text', nullable: true })
  startTree: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  commits: ReportCommit[];

  @Column({ type: 'integer', default: 0 })
  commitCount: number;

  /** Every file with its counts, without hunks. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  files: KeptFile[];

  @Column({ type: 'jsonb', default: () => `'{"count": 0, "additions": 0, "deletions": 0}'` })
  moreFiles: MoreFiles;

  @Column({ type: 'integer', default: 0 })
  additions: number;

  @Column({ type: 'integer', default: 0 })
  deletions: number;

  /** The kept files' git text, joined; null once retention dropped it. Never logged. */
  @Column({ type: 'text', nullable: true, select: false })
  patch: string | null;

  @Column({ type: 'integer', default: 0 })
  patchBytes: number;

  /** The first 80 characters of the prompt that started the turn, plain text. */
  @Column({ type: 'text', default: '' })
  title: string;

  /** GitHub has `endSha` (contracts/git-changes.md, "Pushed or not"). */
  @Column({ type: 'timestamptz', nullable: true })
  pushedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
