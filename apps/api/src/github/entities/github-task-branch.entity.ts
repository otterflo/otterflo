import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique, UpdateDateColumn } from 'typeorm';
import { Chat } from '../../chats/entities/chat.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { PR_STATES, type PullRequestState, WATCH_STOPS, type WatchEvent, type WatchStop } from '../lib/github-types.js';
import { RepoMount } from './repo-mount.entity.js';

/**
 * A conversation's branch in one mounted repo, and the pull request linked to it: a task's
 * (contracts/github.md, "Branches and pull requests") or a chat's ("Repo work in every
 * conversation", "Chats"). Exactly one of `taskId` and `chatId` is set. Made the first time a run
 * of the conversation works on the repo; the branch never changes after. The watch on its pull
 * request ("Watching a pull request") is kept here too.
 */
@Entity({ name: 'github_task_branches' })
@Unique(['mountId', 'taskId'])
@Unique(['mountId', 'chatId'])
@Unique(['mountId', 'branch'])
// The watch sweep's lookup (migration 1796110000000-ConversationBranches).
@Index('idx_github_task_branches_watch_due_at', ['watchDueAt'], { where: '"watch_pending" IS NOT NULL' })
// The workspace's merged changes, newest first (migration 1797810000000-CodeChanges): TypeORM can't express its DESC column.
@Index('idx_github_task_branches_workspace_id_merged_at', { synchronize: false })
@Check(`"pr_state" IS NULL OR "pr_state" IN (${PR_STATES.map((state) => `'${state}'`).join(', ')})`)
@Check('chk_g_t_b_task_id_or_chat_id', `("task_id" IS NULL) <> ("chat_id" IS NULL)`)
@Check('chk_g_t_b_watch_stopped_reason', `"watch_stopped_reason" IS NULL OR "watch_stopped_reason" IN (${WATCH_STOPS.map((stop) => `'${stop}'`).join(', ')})`)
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

  /** The readable task ID, `DEV-12`; null for a chat's branch. */
  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  /** The chat whose branch it is; null for a task's. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat> | null;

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

  /** The newest run that worked on it: the run whose end opens a task's pull request. */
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

  /**
   * Whether its pull request merges, as GitHub last said (`mergeable_state`: `clean`, `unstable`,
   * `blocked`, …), and the head commit it said it of (contracts/github.md, "Ready to merge"). Null
   * when not known: before the first answer, and from anything that may change it until the next.
   */
  @Column({ type: 'text', nullable: true })
  mergeState: string | null;

  @Column({ type: 'text', nullable: true })
  mergeStateSha: string | null;

  /** When GitHub said so, what may change it was heard of, or someone who looked had GitHub asked: a read begun before then isn't kept. */
  @Column({ type: 'timestamptz', nullable: true })
  mergeStateAt: Date | null;

  /** The pull request's size at `mergeStateSha`, from the same answer: for a change with no snapshot, such as a Mac's. */
  @Column({ type: 'integer', nullable: true })
  prAdditions: number | null;

  @Column({ type: 'integer', nullable: true })
  prDeletions: number | null;

  @Column({ type: 'integer', nullable: true })
  prFiles: number | null;

  /** Its pull request is watched: on when Otterflo opened it (contracts/github.md, "Watching a pull request"). */
  @Column({ type: 'boolean', default: false })
  watch: boolean;

  /** Why watching stopped; null while it is on, or before it was ever on. */
  @Column({ type: 'text', nullable: true })
  watchStoppedReason: WatchStop | null;

  /** Wakes so far. */
  @Column({ type: 'integer', default: 0 })
  watchWakes: number;

  /** Wakes in a row with no new commits pushed: at 10, watching stops. */
  @Column({ type: 'integer', default: 0 })
  watchIdleWakes: number;

  /** GitHub's events waiting to wake the conversation, from outside Otterflo. */
  @Column({ type: 'jsonb', nullable: true })
  watchPending: WatchEvent[] | null;

  /** When the waiting events wake it: 2 minutes after the first, so several wake it once. */
  @Column({ type: 'timestamptz', nullable: true })
  watchDueAt: Date | null;

  /** The run the last wake started. */
  @Column({ type: 'uuid', nullable: true })
  watchRunId: string | null;

  /** What the strip says about the last wake that didn't happen, such as a Mac that stayed offline. */
  @Column({ type: 'text', nullable: true })
  watchNote: string | null;

  /** The head and base commits of the last conflict GitHub reported (`<head>:<base>`), so one conflict wakes it once. */
  @Column({ type: 'text', nullable: true })
  watchConflict: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
