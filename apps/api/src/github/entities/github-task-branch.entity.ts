import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { PR_STATES, type PullRequestState } from '../lib/github-types.js';
import { RepoMount } from './repo-mount.entity.js';

/**
 * A task's branch in one mounted repo, and the pull request linked to it (contracts/github.md,
 * "Branches and pull requests"). Made the first time a run works on the task with the repo; the
 * branch never changes after.
 */
@Entity({ name: 'github_task_branches' })
@Unique(['mountId', 'taskId'])
@Unique(['mountId', 'branch'])
@Check(`"pr_state" IS NULL OR "pr_state" IN (${PR_STATES.map((state) => `'${state}'`).join(', ')})`)
export class GithubTaskBranch {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'uuid' })
  mountId: string;
  @ManyToOne(() => RepoMount, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mount_id' })
  mount?: Relation<RepoMount>;

  /** The readable task ID, `DEV-12`. */
  @Column({ type: 'text' })
  taskId: string;

  @Column({ type: 'text' })
  branch: string;

  @Column({ type: 'text' })
  baseBranch: string;

  /** Whose run started the branch: the task moves to Done as GitHub for them. */
  @Column({ type: 'uuid', nullable: true })
  startedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'started_by' })
  starter?: Relation<User> | null;

  /** The newest run that worked on it: the run whose end opens the pull request. */
  @Column({ type: 'uuid', nullable: true })
  lastRunId: string | null;

  @Column({ type: 'text', nullable: true })
  pushedSha: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  pushedAt: Date | null;

  @Column({ type: 'integer', nullable: true })
  prNumber: number | null;

  @Column({ type: 'text', nullable: true })
  prUrl: string | null;

  @Column({ type: 'text', nullable: true })
  prTitle: string | null;

  @Column({ type: 'text', nullable: true })
  prState: PullRequestState | null;

  @Column({ type: 'boolean', default: false })
  prDraft: boolean;

  @Column({ type: 'text', nullable: true })
  headSha: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  mergedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
